"""Tests for pano, against an in-process fake of the Panorama MCP endpoint.

Run: python3 cli/test_pano.py
"""

import contextlib
import importlib.machinery
import importlib.util
import io
import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
_loader = importlib.machinery.SourceFileLoader('pano', os.path.join(HERE, 'pano'))
_spec = importlib.util.spec_from_loader('pano', _loader)
pano = importlib.util.module_from_spec(_spec)
_loader.exec_module(pano)

KEY = 'Bearer pano_test'
ME, OTHER = 'me', 'other'

PROJECTS = [
    {'_id': 'p1', 'name': 'Alpha', 'status': 'active', 'memberIds': [ME]},
    {'_id': 'p2', 'name': 'Beta shared', 'memberIds': [ME, OTHER]},  # no status = live
    {'_id': 'p3', 'name': 'Gamma', 'status': 'done', 'memberIds': [ME]},
    {'_id': 'p4', 'name': 'Alphabet', 'status': 'active', 'memberIds': [ME]},
]
TASKS = [
    {'_id': 't1', 'projectId': 'p1', 'title': 'b task', 'status': 'todo', 'deadline': '2026-12-10T00:00:00.000Z', 'userId': ME},
    {'_id': 't2', 'projectId': 'p1', 'title': 'a done', 'status': 'done', 'deadline': None, 'userId': ME},
    {'_id': 't3', 'projectId': 'p1', 'title': 'no status', 'deadline': None, 'userId': ME, 'isUrgent': True},
    {'_id': 't4', 'projectId': 'p2', 'title': 'mine in shared', 'status': 'in_progress', 'deadline': None, 'userId': ME},
    {'_id': 't5', 'projectId': 'p2', 'title': 'theirs in shared', 'status': 'todo', 'deadline': None, 'userId': OTHER},
    {'_id': 't6', 'projectId': 'p3', 'title': 'in done project', 'status': 'todo', 'deadline': None, 'userId': ME},
] + [{'_id': f'z{i:03d}', 'projectId': 'p4', 'title': f'bulk {i:03d}', 'status': 'todo', 'deadline': None, 'userId': ME}
     for i in range(450)]
NOTE = {'id': 'n1', 'title': 'Hello', 'content': '# Body\n\nline', 'projectId': 'p1', 'updatedAt': '2026-11-01T10:00:00Z'}
WHERE_FIELDS = {'tasks': {'_id', 'title', 'status', 'deadline', 'projectId', 'isUrgent', 'isImportant'},
                'projects': {'_id', 'name'}, 'notes': {'_id', 'projectId', 'title'}}


def match(doc, where):
    """Minimal evaluator of the server's where DSL."""
    for k, v in where.items():
        if k == 'and':
            if not all(match(doc, w) for w in v):
                return False
            continue
        if k == 'or':
            if not any(match(doc, w) for w in v):
                return False
            continue
        if k not in WHERE_FIELDS[match.collection]:
            raise ValueError(f'Unknown where field "{k}"')
        val = doc.get(k)
        ops = v if isinstance(v, dict) else {'eq': v}
        for op, x in ops.items():
            ok = {'eq': lambda: val == x, 'ne': lambda: val != x, 'in': lambda: val in x,
                  'nin': lambda: val not in x, 'gt': lambda: val is not None and val > x,
                  'lte': lambda: val is not None and val <= x}[op]()
            if not ok:
                return False
    return True


class Fake:
    calls = []
    rate_limit_next = 0


def tool(name, args):
    Fake.calls.append((name, args))
    if Fake.rate_limit_next:
        Fake.rate_limit_next -= 1
        raise RuntimeError(f'Rate limit exceeded: tool "{name}" called 10 times in 2 seconds')
    if name == 'tool_collectionQuery':
        coll = args['collection']
        match.collection = coll
        docs = {'tasks': [t for t in TASKS if t['userId'] == ME],  # owner-scoped, like the server
                'projects': PROJECTS, 'notes': [{'_id': 'n1', 'projectId': 'p1', 'title': 'Hello',
                                                 'updatedAt': '2026-11-01T10:00:00Z'}]}[coll]
        docs = [d for d in docs if match(d, args.get('where') or {})]
        if args.get('sort') == {'_id': 1}:
            docs.sort(key=lambda d: d['_id'])
        docs = docs[:min(200, args.get('limit') or 50)]
        if args.get('select'):
            keep = (set(args['select']) & (WHERE_FIELDS[coll] | {'updatedAt'})) | {'_id'}  # the server always returns _id
            docs = [{k: v for k, v in d.items() if k in keep} for d in docs]
        return {'data': {coll: docs, 'total': len(docs)}, 'summary': '', 'metadata': {}}
    if name == 'tool_tasksByProject':
        rows = [{'id': t['_id'], 'projectId': t['projectId'], 'title': t['title'], 'status': t.get('status') or 'todo',
                 'deadline': t['deadline'], 'isUrgent': bool(t.get('isUrgent')), 'isImportant': False}
                for t in TASKS if t['projectId'] == args['projectId'] and t.get('status') not in ('done', 'idea')]
        return {'data': {'tasks': rows, 'total': len(rows)}}
    if name == 'tool_noteById':
        return {'data': {'note': NOTE if args['noteId'] == 'n1' else None}}
    if name == 'tool_bad':
        return {'error': {'code': 'X', 'message': 'boom', 'suggestion': 'try again'}}
    raise ValueError(f'Unknown tool: {name}')


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.headers.get('Authorization') != KEY:
            return self.reply(401, {'jsonrpc': '2.0', 'id': None,
                                    'error': {'code': -32000, 'message': 'Unauthorized: invalid API key'}})
        if body['method'] == 'tools/list':
            return self.reply(200, {'jsonrpc': '2.0', 'id': 1, 'result': {'tools': [
                {'name': 'tool_noteById', 'description': 'Fetch a note.\nMore.',
                 'inputSchema': {'properties': {'noteId': {}}}}]}})
        p = body['params']
        try:
            payload = tool(p['name'], p.get('arguments') or {})
        except Exception as e:  # the server answers a thrown tool error as a JSON-RPC error
            return self.reply(200, {'jsonrpc': '2.0', 'id': 1, 'error': {'code': -32603, 'message': str(e)}})
        self.reply(200, {'jsonrpc': '2.0', 'id': 1,
                         'result': {'content': [{'type': 'text', 'text': json.dumps(payload)}]}})

    def reply(self, code, obj):
        raw = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


def run(*argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = pano.main(list(argv))
    return code, out.getvalue(), err.getvalue()


class PanoTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = HTTPServer(('127.0.0.1', 0), Handler)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.env = {'PANO_URL': f'http://127.0.0.1:{cls.server.server_port}/mcp', 'PANO_KEY': 'pano_test'}

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def setUp(self):
        self.saved = {k: os.environ.get(k) for k in self.env}
        os.environ.update(self.env)
        Fake.calls, Fake.rate_limit_next = [], 0
        pano._calls.clear()

    def tearDown(self):
        for k, v in self.saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    # -- generic layer

    def test_tools_one_line_each(self):
        code, out, _ = run('tools')
        self.assertEqual(code, 0)
        self.assertEqual(out, 'tool_noteById\tnoteId\tFetch a note.\n')

    def test_call_and_schema_accept_json_flag(self):
        code, out, _ = run('call', 'noteById', '{"noteId":"n1"}', '--json')
        self.assertEqual(code, 0)
        json.loads(out)

    def test_call_prints_payload_and_accepts_short_name(self):
        code, out, _ = run('call', 'noteById', '{"noteId":"n1"}', '--data')
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)['note']['title'], 'Hello')

    def test_call_rewrites_guessed_argument_names(self):
        code, out, err = run('call', 'collectionQuery',
                             '{"collection":"tasks","filter":{"_id":"t1"},"fields":["title"]}', '--data')
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)['tasks'], [{'_id': 't1', 'title': 'b task'}])
        self.assertIn('takes "select", not "fields"', err)
        code, out, _ = run('call', 'noteById', '{"id":"n1"}', '--data')
        self.assertEqual((code, json.loads(out)['note']['id']), (0, 'n1'))

    def test_unknown_tool_exits_1_on_stderr(self):
        code, out, err = run('call', 'nope')
        self.assertEqual((code, out), (1, ''))
        self.assertIn('Unknown tool: tool_nope', err)

    def test_tool_error_payload_exits_1(self):
        code, _, err = run('call', 'bad')
        self.assertEqual(code, 1)
        self.assertIn('boom (try again)', err)

    def test_bad_key_exits_3(self):
        os.environ['PANO_KEY'] = 'wrong'
        code, out, err = run('tools')
        self.assertEqual((code, out), (3, ''))
        self.assertIn('401', err)

    def test_server_down_exits_4(self):
        os.environ['PANO_URL'] = 'http://127.0.0.1:9/mcp'
        code, _, err = run('tools')
        self.assertEqual(code, 4)
        self.assertIn('unreachable', err)

    def test_invalid_json_args_exits_2(self):
        code, _, err = run('call', 'noteById', '{bad')
        self.assertEqual(code, 2)
        self.assertIn('not valid JSON', err)

    def test_split_json_hints_stdin(self):
        # An apostrophe inside a single-quoted payload closes the shell string, so the
        # tail arrives as extra words. The error must name the stdin fix, not just
        # argparse's "unrecognized arguments".
        code, out, err = run('call', 'updateTask',
                             '{"taskId":"t1","appendNotes":"le message d', 'Ariadne"}')
        self.assertEqual((code, out), (2, ''))
        self.assertIn('split by the shell', err)
        self.assertIn('- < args.json', err)

    def test_call_reads_json_from_stdin(self):
        saved = sys.stdin
        sys.stdin = io.StringIO('{"noteId":"n1"}')
        try:
            code, out, _ = run('call', 'noteById', '-', '--data')
        finally:
            sys.stdin = saved
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)['note']['title'], 'Hello')

    def test_key_read_from_claude_json(self):
        del os.environ['PANO_KEY']
        path = os.path.join(HERE, '.test-claude.json')
        with open(path, 'w') as f:
            json.dump({'mcpServers': {'panorama': {'headers': {'Authorization': KEY}}}}, f)
        os.environ['PANO_CLAUDE_JSON'] = path
        try:
            self.assertEqual(run('tools')[0], 0)
        finally:
            os.remove(path)
            del os.environ['PANO_CLAUDE_JSON']

    def test_rate_limit_is_retried(self):
        Fake.rate_limit_next = 1
        pano.RATE_WINDOW = 0.05
        try:
            code, out, _ = run('note', 'n1', '--body')
        finally:
            pano.RATE_WINDOW = 2.0
        self.assertEqual((code, out), (0, '# Body\n\nline\n'))

    # -- projects

    def test_projects_hides_done_and_keeps_status_less(self):
        code, out, _ = run('projects')
        self.assertEqual(code, 0)
        self.assertEqual([l.split('\t')[1] for l in out.splitlines()], ['Alpha', 'Alphabet', 'Beta shared'])
        self.assertEqual(len(run('projects', '--all')[1].splitlines()), 4)

    def test_project_name_resolution(self):
        self.assertEqual(run('tasks', '-p', 'alpha', '--fields', '_id', '--status', 'all')[1].split(), ['t1', 't2', 't3'])
        code, _, err = run('tasks', '-p', 'alph')
        self.assertEqual(code, 1)
        self.assertIn('matches several projects', err)
        self.assertEqual(run('tasks', '-p', 'nothing')[0], 1)

    # -- tasks

    def test_open_tasks_include_status_less_and_co_members_tasks(self):
        code, out, _ = run('tasks', '-p', 'p1', '-p', 'p2', '--fields', '_id')
        self.assertEqual(code, 0)
        self.assertEqual(sorted(out.split()), ['t1', 't3', 't4', 't5'])
        # tool_tasksByProject is called for the shared project only
        self.assertEqual([a['projectId'] for n, a in Fake.calls if n == 'tool_tasksByProject'], ['p2'])

    def test_done_status_warns_about_shared_projects(self):
        code, out, err = run('tasks', '-p', 'p2', '--status', 'done')
        self.assertEqual((code, out), (0, ''))
        self.assertIn('Beta shared', err)

    def test_active_group_pages_past_200(self):
        code, out, _ = run('tasks', '--active', '--group')
        self.assertEqual(code, 0)
        headers = [l for l in out.splitlines() if l.startswith('## ')]
        self.assertEqual(headers, ['## Alpha (p1) 2', '## Alphabet (p4) 450', '## Beta shared (p2) 2'])
        self.assertNotIn('in done project', out)
        pages = [a for n, a in Fake.calls if n == 'tool_collectionQuery' and a['collection'] == 'tasks']
        self.assertEqual(len(pages), 3)

    def test_compact_line_format_and_sort(self):
        out = run('tasks', '-p', 'p1')[1].splitlines()
        self.assertEqual(out[0], 't1\tb task\ttodo\t2026-12-10')  # dated first, ISO cut to the day
        self.assertEqual(out[1], 't3\tno status\t-\t-')

    def test_filters_and_limit(self):
        self.assertEqual(run('tasks', '--active', '--urgent', '--fields', '_id')[1].split(), ['t3'])
        self.assertEqual(run('tasks', '--active', '--due-before', '2026-12-31', '--fields', '_id')[1].split(), ['t1'])
        self.assertEqual(len(run('tasks', '--active', '--limit', '5')[1].splitlines()), 5)

    def test_tasks_json(self):
        rows = json.loads(run('tasks', '-p', 'p1', '--json', '--fields', '_id,title')[1])
        self.assertEqual({r['_id'] for r in rows}, {'t1', 't3'})

    # -- notes

    def test_note_markdown_and_missing(self):
        out = run('note', 'n1')[1]
        self.assertTrue(out.startswith('# Hello\n<!-- id=n1 project=p1'))
        self.assertTrue(out.endswith('# Body\n\nline\n'))
        code, _, err = run('note', 'zz')
        self.assertEqual(code, 1)
        self.assertIn('Note not found', err)

    def test_notes_of_project(self):
        self.assertEqual(run('notes', '-p', 'Alpha')[1], 'n1\tHello\t2026-11-01\n')

    def test_query_rejects_unknown_where_field(self):
        code, _, err = run('query', 'projects', '{"status":"active"}')
        self.assertEqual(code, 1)
        self.assertIn('Unknown where field', err)


if __name__ == '__main__':
    unittest.main(verbosity=1)
