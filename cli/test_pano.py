"""Tests for pano, against an in-process fake of the Panorama MCP endpoint.

Run: python3 cli/test_pano.py
"""

import contextlib
import datetime
import importlib.machinery
import importlib.util
import io
import json
import os
import sys
import tempfile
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
NOTES = [  # in p4, the lowest _id is the oldest note
    {'_id': 'n1', 'projectId': 'p1', 'title': 'Hello', 'updatedAt': '2026-11-01T10:00:00Z'},
    {'_id': 'a1', 'projectId': 'p4', 'title': 'Old', 'updatedAt': '2026-01-01T10:00:00Z'},
    {'_id': 'b1', 'projectId': 'p4', 'title': 'New', 'updatedAt': '2026-12-01T10:00:00Z'},
]
WHERE_FIELDS = {'tasks': {'_id', 'title', 'status', 'deadline', 'projectId', 'isUrgent', 'isImportant',
                          'createdAt', 'updatedAt', 'tags'},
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
        for op in ops:
            if op not in ('eq', 'ne', 'in', 'nin', 'gt', 'gte', 'lt', 'lte'):
                raise ValueError(f'Unknown where operator(s) on "{k}": {op}. Use eq, ne, lt, lte, '
                                 'gt, gte, in, nin without a "$" prefix')
        for op, x in ops.items():
            ok = {'eq': lambda: val == x, 'ne': lambda: val != x, 'in': lambda: val in x,
                  'nin': lambda: val not in x, 'gt': lambda: val is not None and val > x,
                  'gte': lambda: val is not None and val >= x,
                  'lt': lambda: val is not None and val < x,
                  'lte': lambda: val is not None and val <= x}[op]()
            if not ok:
                return False
    return True


class Fake:
    calls = []
    caller = None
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
                'projects': PROJECTS, 'notes': NOTES}[coll]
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
    if name == 'tool_createTask':
        if not str(args.get('author') or '').strip():
            return {'error': {'code': 'MISSING_PARAMETER', 'message': 'author is required'}}
        if args.get('projectId') == 'gone':
            return {'error': {'code': 'PROJECT_NOT_FOUND', 'message': 'Project not found: "gone"'}}
        return {'data': {'taskId': 'new1', 'title': args['title'], 'author': args['author'],
                         'projectId': args.get('projectId')}}
    if name == 'tool_noteById':
        return {'data': {'note': NOTE if args['noteId'] == 'n1' else None}}
    if name == 'tool_semanticSearch':
        hits = [{'kind': 'note', 'id': f'note:{i}', 'title': f'hit {i}', 'url': None, 'score': 0.5 - i / 10}
                for i in range(min(args.get('limit') or 10, 3))]
        return {'data': {'results': hits, 'total': len(hits)}, 'summary': '', 'metadata': {}}
    if name == 'tool_bad':
        return {'error': {'code': 'X', 'message': 'boom', 'suggestion': 'try again'}}
    raise ValueError(f'Unknown tool: {name}')


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        Fake.caller = self.headers.get('X-Pano-Caller')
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
        cls.spool_dir = tempfile.mkdtemp()
        cls.env = {'PANO_URL': f'http://127.0.0.1:{cls.server.server_port}/mcp', 'PANO_KEY': 'pano_test',
                   'PANO_SPOOL': os.path.join(cls.spool_dir, 'pending-tasks.jsonl')}

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def setUp(self):
        self.saved = {k: os.environ.get(k) for k in self.env}
        os.environ.update(self.env)
        Fake.calls, Fake.rate_limit_next = [], 0
        for f in os.listdir(self.spool_dir):
            os.remove(os.path.join(self.spool_dir, f))
        pano._calls.clear()
        pano._tsv_hint = False

    def tearDown(self):
        for k, v in self.saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    # -- task creation: author is required

    def without_author_env(self):
        for k in ('PANO_AUTHOR', 'AGENT_JOB_ID'):
            if k in os.environ:
                self.addCleanup(os.environ.__setitem__, k, os.environ.pop(k))

    def test_add_requires_author(self):
        self.without_author_env()
        code, out, err = run('add', 'Do X')
        self.assertEqual((code, out), (2, ''))
        self.assertIn('author is required', err)
        self.assertFalse([c for c in Fake.calls if c[0] == 'tool_createTask'])

    def test_add_sends_author_and_resolves_project(self):
        self.without_author_env()
        code, out, _ = run('add', 'Do X', '--author', 'skill /coach', '-p', 'Gamma', '--tag', 'a', '--urgent')
        self.assertEqual(code, 0)
        self.assertEqual(out, 'new1\tDo X\tauthor=skill /coach\n')
        name, args = [c for c in Fake.calls if c[0] == 'tool_createTask'][0]
        self.assertRegex(args.pop('requestId'), r'^[0-9a-f]{32}$')
        self.assertEqual(args, {'title': 'Do X', 'author': 'skill /coach', 'projectId': 'p3',
                                'tags': ['a'], 'isUrgent': True})

    def spooled(self, suffix=''):
        path = os.environ['PANO_SPOOL'].replace('.jsonl', suffix + '.jsonl')
        if not os.path.exists(path):
            return []
        with open(path) as f:
            return [json.loads(l) for l in f if l.strip()]

    def test_add_with_server_down_queues_then_next_call_sends_it(self):
        self.without_author_env()
        up = os.environ['PANO_URL']
        os.environ['PANO_URL'] = 'http://127.0.0.1:9/mcp'
        code, out, err = run('add', 'Do X', '--author', 'skill /x')
        self.assertEqual((code, out), (5, ''))
        self.assertIn('queued', err)
        self.assertIn('Do not create it again', err)
        [entry] = self.spooled()
        self.assertEqual(entry['args']['title'], 'Do X')
        rid = entry['args']['requestId']
        # still down: the queued task stays queued, nothing doubled
        run('projects')
        self.assertEqual(len(self.spooled()), 1)
        os.environ['PANO_URL'] = up
        code, _, err = run('projects')
        self.assertEqual(code, 0)
        self.assertIn('sent queued task new1\tDo X', err)
        self.assertEqual(self.spooled(), [])
        sent = [a for n, a in Fake.calls if n == 'tool_createTask']
        self.assertEqual([a['requestId'] for a in sent], [rid])

    def test_call_create_task_is_queued_too(self):
        os.environ['PANO_URL'] = 'http://127.0.0.1:9/mcp'
        code, _, _ = run('call', 'createTask', '{"title":"Do Y","author":"skill /y"}')
        self.assertEqual(code, 5)
        self.assertEqual(self.spooled()[0]['args']['title'], 'Do Y')

    def test_queued_task_the_server_refuses_moves_to_rejected(self):
        with open(os.environ['PANO_SPOOL'], 'w') as f:
            f.write(json.dumps({'args': {'title': 'Bad', 'author': 'a', 'projectId': 'gone', 'requestId': 'r1'}}) + '\n')
            f.write(json.dumps({'args': {'title': 'Good', 'author': 'a', 'requestId': 'r2'}}) + '\n')
        code, _, err = run('projects')
        self.assertEqual(code, 0)
        self.assertIn('refused by the server', err)
        self.assertIn('sent queued task new1\tGood', err)
        self.assertEqual(self.spooled(), [])
        self.assertEqual([e['args']['title'] for e in self.spooled('.rejected')], ['Bad'])

    def test_add_author_defaults_from_env(self):
        self.without_author_env()
        os.environ['AGENT_JOB_ID'] = 'job-123'
        self.addCleanup(os.environ.pop, 'AGENT_JOB_ID', None)
        code, out, _ = run('add', 'Do X')
        self.assertEqual((code, out), (0, 'new1\tDo X\tauthor=agent job-123\n'))
        os.environ['PANO_AUTHOR'] = 'Claude Code cto'
        self.addCleanup(os.environ.pop, 'PANO_AUTHOR', None)
        code, out, _ = run('add', 'Do X')
        self.assertEqual(out, 'new1\tDo X\tauthor=Claude Code cto\n')

    def test_add_refuses_the_ui_author(self):
        self.without_author_env()
        code, _, err = run('add', 'Do X', '--author', 'UI Pano')
        self.assertEqual(code, 2)
        self.assertIn('reserved', err)

    def test_call_create_task_checks_author(self):
        self.without_author_env()
        code, _, err = run('call', 'createTask', '{"title":"Do X"}')
        self.assertEqual(code, 2)
        self.assertIn('author is required', err)
        code, out, _ = run('call', 'createTask', '{"title":"Do X","author":"skill /x"}', '--data')
        self.assertEqual((code, json.loads(out)['author']), (0, 'skill /x'))

    # -- generic layer

    def test_tools_one_line_each(self):
        code, out, _ = run('tools')
        self.assertEqual(code, 0)
        self.assertEqual(out, 'tool_noteById\tnoteId\tFetch a note.\n')

    def test_call_and_schema_accept_json_flag(self):
        code, out, _ = run('call', 'noteById', '{"noteId":"n1"}', '--json')
        self.assertEqual(code, 0)
        json.loads(out)

    def test_caller_header_names_job_session_and_pane(self):
        for k, v in (('AGENT_JOB_ID', 'job-9'), ('CLAUDE_CODE_SESSION_ID', 'sess-1'), ('KOVA_PANE_ID', '42')):
            self.addCleanup(os.environ.__setitem__, k, os.environ[k]) if k in os.environ else \
                self.addCleanup(os.environ.pop, k, None)
            os.environ[k] = v
        code, _, _ = run('call', 'noteById', '{"noteId":"n1"}')
        self.assertEqual(code, 0)
        self.assertTrue(Fake.caller.startswith('pano job=job-9 session=sess-1 pane=42 cwd=/'), Fake.caller)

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

    def test_call_rows_unwraps_the_collection_list(self):
        code, out, _ = run('call', 'collectionQuery', '{"collection":"tasks"}', '--rows')
        self.assertEqual(code, 0)
        rows = json.loads(out)  # a list, not {"data": {"tasks": [...]}}
        self.assertTrue(isinstance(rows, list) and rows)
        self.assertIn('b task', [r['title'] for r in rows])

    def test_call_rows_refuses_a_payload_without_one_list(self):
        code, out, err = run('call', 'noteById', '{"noteId":"n1"}', '--rows')
        self.assertEqual((code, out), (2, ''))
        self.assertIn('--rows', err)

    # -- semantic search: the envelope is {"data": {"results": [...]}}, and no hit carries a snippet

    def test_search_one_line_per_hit(self):
        code, out, _ = run('search', 'Unipile')
        self.assertEqual(code, 0)
        lines = out.rstrip('\n').split('\n')
        self.assertEqual(len(lines), 3)
        self.assertEqual(lines[0], 'note\tnote:0\thit 0\t0.500')
        self.assertEqual([c[0] for c in Fake.calls], ['tool_semanticSearch'])

    def test_search_limit_and_json(self):
        code, out, _ = run('search', 'Unipile', '-n', '2', '--json')
        self.assertEqual(code, 0)
        self.assertEqual([r['title'] for r in json.loads(out)], ['hit 0', 'hit 1'])
        self.assertEqual(Fake.calls[-1][1], {'query': 'Unipile', 'limit': 2})

    def test_search_empty_query_exits_2(self):
        code, out, err = run('search', '  ')
        self.assertEqual((code, out), (2, ''))
        self.assertIn('query is empty', err)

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

    def test_refused_local_app_falls_back_to_the_remote_instance(self):
        up = os.environ.pop('PANO_URL')
        for name, value in (('DEFAULT_URL', 'http://127.0.0.1:9/mcp'), ('_fallback_hint', False)):
            self.addCleanup(setattr, pano, name, getattr(pano, name))
            setattr(pano, name, value)
        self.addCleanup(os.environ.pop, 'PANO_FALLBACK_URL', None)
        os.environ['PANO_FALLBACK_URL'] = up
        code, _, err = run('add', 'Do X', '--author', 'skill /x')
        self.assertEqual(code, 0)
        self.assertIn('refused the connection, using ' + up, err)
        self.assertEqual(self.spooled(), [])
        os.environ['PANO_FALLBACK_URL'] = ''
        code, _, err = run('tools')
        self.assertEqual(code, 4)
        # an explicit PANO_URL is never rerouted
        os.environ.update(PANO_URL='http://127.0.0.1:9/mcp', PANO_FALLBACK_URL=up)
        self.assertEqual(run('tools')[0], 4)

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

    def test_fields_id_is_an_alias_for_underscore_id(self):
        # `--fields id` used to render a dash column: every collection keys on `_id`.
        self.assertEqual(run('tasks', '-p', 'alpha', '--fields', 'id', '--status', 'all')[1].split(),
                         ['t1', 't2', 't3'])

    def test_unknown_field_is_named_on_stderr(self):
        code, out, err = run('tasks', '-p', 'alpha', '--fields', 'idd', '--status', 'all')
        self.assertEqual(code, 0)
        self.assertEqual(len(out.splitlines()), 3)  # the dash cells still print
        self.assertIn('no row carries idd', err)

    def test_unknown_field_is_named_on_stderr_in_json_mode(self):
        # `--fields idd --json` used to dump the rows and say nothing, where the table mode named it.
        code, out, err = run('tasks', '-p', 'alpha', '--fields', 'idd', '--status', 'all', '--json')
        self.assertEqual(code, 0)
        self.assertEqual(len(json.loads(out)), 3)
        self.assertIn('no row carries idd', err)
        code, _, err = run('query', 'tasks', '--fields', 'idd', '--json')
        self.assertEqual(code, 0)
        self.assertIn('no row carries idd', err)

    def test_tsv_redirected_to_a_file_points_at_json(self):
        # `pano tasks --fields … > f` then json.load(f) died on the TSV (06/12 and 11/12/2026).
        err = io.StringIO()
        with tempfile.TemporaryFile('w+') as f:
            with contextlib.redirect_stdout(f), contextlib.redirect_stderr(err):
                code = pano.main(['tasks', '-p', 'p1', '--fields', '_id'])
            f.seek(0)
            body = f.read()
        self.assertEqual(code, 0)
        self.assertEqual(body.split(), ['t1', 't3'])
        self.assertEqual(len(err.getvalue().splitlines()), 1)
        self.assertIn('add --json', err.getvalue())

    def test_tsv_into_a_pipe_stays_quiet(self):
        code, out, err = run('tasks', '-p', 'p1', '--fields', '_id')
        self.assertEqual((code, err), (0, ''))
        self.assertEqual(out.split(), ['t1', 't3'])

    def test_json_redirected_to_a_file_says_nothing(self):
        err = io.StringIO()
        with tempfile.TemporaryFile('w+') as f:
            with contextlib.redirect_stdout(f), contextlib.redirect_stderr(err):
                code = pano.main(['tasks', '-p', 'p1', '--json'])
        self.assertEqual((code, err.getvalue()), (0, ''))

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

    def test_all_is_the_sibling_of_projects_all(self):
        # `pano projects --all` existed, `pano tasks --all` was an argparse error (exit 2, usage
        # text on stderr) although `--status all` did the same thing: one flag per word, not two.
        self.assertEqual(run('tasks', '-p', 'p1', '--all', '--fields', '_id')[1].split(),
                         ['t1', 't2', 't3'])
        code, _, err = run('tasks', '-p', 'p1', '--all', '--status', 'todo')
        self.assertEqual(code, 2)
        self.assertIn('use either --all or --status', err)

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

    def test_search_filters_on_title(self):
        self.assertEqual(run('tasks', '-p', 'p1', '-s', 'NO STATUS', '--fields', '_id')[1].split(), ['t3'])
        self.assertEqual(run('tasks', '-p', 'p1', '-s', 'nothing')[1], '')

    def test_hide_waiting_leaves_out_tasks_whose_follow_up_is_not_due(self):
        waiting = [
            {'_id': 'w1', 'projectId': 'p5', 'title': 'follow-up later', 'status': 'todo',
             'deadline': '2099-01-01T00:00:00.000Z', 'tags': ['attente'], 'userId': ME},
            {'_id': 'w2', 'projectId': 'p5', 'title': 'follow-up due', 'status': 'todo',
             'deadline': '2020-01-01T00:00:00.000Z', 'tags': ['attente'], 'userId': ME},
            {'_id': 'w3', 'projectId': 'p5', 'title': 'plain', 'status': 'todo', 'deadline': None,
             'tags': ['x'], 'userId': ME},
        ]
        project = {'_id': 'p5', 'name': 'Waiting room', 'status': 'active', 'memberIds': [ME]}
        TASKS.extend(waiting)
        PROJECTS.append(project)
        self.addCleanup(lambda: [TASKS.remove(t) for t in waiting] and None)
        self.addCleanup(PROJECTS.remove, project)
        self.assertEqual(sorted(run('tasks', '-p', 'p5', '--fields', '_id')[1].split()), ['w1', 'w2', 'w3'])
        self.assertEqual(sorted(run('tasks', '-p', 'p5', '--hide-waiting', '--fields', '_id')[1].split()), ['w2', 'w3'])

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

    def test_query_search_filters_any_string_field(self):
        out = run('query', 'tasks', '{"projectId":"p1"}', '-s', 'b task', '--fields', '_id')
        self.assertEqual(out[1].split(), ['t1'])
        self.assertEqual(run('query', 'tasks', '{"projectId":"p1"}', '-s', 'zzz')[0], 0)

    def test_query_where_id_means_underscore_id(self):
        run('query', 'tasks', '{"id":{"in":["t1"]}}', '--fields', 'id')
        self.assertEqual(Fake.calls[-1][1]['where'], {'_id': {'in': ['t1']}})
        run('query', 'tasks', '{"and":[{"id":{"in":["t1"]}},{"or":[{"id":{"eq":"t1"}}]}]}', '--fields', 'id')
        self.assertNotIn('"id"', json.dumps(Fake.calls[-1][1]['where']))

    def test_query_contains_is_applied_client_side(self):
        code, out, _ = run('query', 'tasks', '{"projectId":"p1","title":{"contains":"B TASK"}}', '--fields', '_id')
        self.assertEqual((code, out.split()), (0, ['t1']))
        self.assertEqual(Fake.calls[-1][1]['where'], {'projectId': 'p1'})

    def test_unknown_where_operator_hints_the_search_flag(self):
        code, _, err = run('query', 'tasks', '{"title":{"regex":"Relancer"}}')
        self.assertEqual(code, 1)
        self.assertIn('Unknown where operator', err)
        self.assertIn('-s TERM', err)

    def test_query_bare_date_goes_out_in_both_shapes(self):
        # `createdAt`/`updatedAt` hold datetimes and the server only turns an operand into a Date
        # when it carries a time, so a bare date compared as a string against a Date matched
        # nothing, silently. It now goes out twice: the string leg (right on `deadline`, a plain
        # YYYY-MM-DD string) and the ISO leg (the whole local day, right on the datetimes).
        code, _, _ = run('query', 'tasks', '{"createdAt":{"gte":"2026-12-04","lte":"2026-12-05"}}',
                         '--fields', '_id')
        self.assertEqual(code, 0)
        where = [c for c in Fake.calls if c[0] == 'tool_collectionQuery'][0][1]['where']
        self.assertEqual([leg['or'][0] for leg in where['and']],
                         [{'createdAt': {'gte': '2026-12-04'}}, {'createdAt': {'lte': '2026-12-05'}}])
        low = datetime.datetime.fromisoformat(where['and'][0]['or'][1]['createdAt']['gte'])
        high = datetime.datetime.fromisoformat(where['and'][1]['or'][1]['createdAt']['lte'])
        self.assertIsNotNone(low.utcoffset())
        self.assertEqual((low.isoformat()[:10], low.timetz().strftime('%H:%M:%S.%f')),
                         ('2026-12-04', '00:00:00.000000'))
        self.assertEqual((high.isoformat()[:10], high.timetz().strftime('%H:%M:%S.%f')),
                         ('2026-12-05', '23:59:59.999000'))

    def test_bare_date_expansion_leaves_the_other_clauses_alone(self):
        where = pano.expand_bare_dates({'and': [{'status': {'in': ['todo']}},
                                                {'deadline': {'lte': '2026-12-20'}, 'title': 'x'}]})
        self.assertEqual(where['and'][0], {'status': {'in': ['todo']}})
        self.assertEqual(where['and'][1]['and'][0], {'title': 'x'})
        self.assertEqual(where['and'][1]['and'][1], {'or': [
            {'deadline': {'lte': '2026-12-20'}},
            {'deadline': {'lte': pano.day_iso('2026-12-20', 'lte')}}]})
        self.assertEqual(pano.expand_bare_dates({'status': 'todo'}), {'status': 'todo'})

    # -- results that were wrong without an error

    def test_query_limit_cuts_after_the_sort(self):
        # Paging is by _id: cutting at --limit before sorting returned the first ids (t1, t2),
        # sorted among themselves, instead of the top of the sort.
        out = run('query', 'tasks', '--fields', '_id,title', '--sort', '{"title":-1}', '--limit', '2')[1]
        self.assertEqual(out, 't3\tno status\nt4\tmine in shared\n')

    def test_query_sorts_on_a_key_outside_fields(self):
        # The sort key was not fetched when --fields left it out, so nothing was sorted.
        code, out, err = run('query', 'tasks', '--fields', '_id', '--sort', '{"title":-1}', '--limit', '2', '--json')
        self.assertEqual((code, json.loads(out), err), (0, [{'_id': 't3'}, {'_id': 't4'}], ''))
        code, _, err = run('query', 'tasks', '--sort', '["title"]')
        self.assertEqual(code, 2)
        self.assertIn('--sort wants a JSON object', err)

    def test_notes_limit_keeps_the_most_recent(self):
        self.assertEqual(run('notes', '-p', 'Alphabet', '--limit', '1', '--fields', '_id')[1], 'b1\n')
        self.assertEqual(run('notes', '-p', 'Alphabet', '--fields', '_id')[1], 'b1\na1\n')

    def test_mixed_statuses_keep_co_members_open_tasks(self):
        # `--status todo,done` skipped tool_tasksByProject altogether: the co-member's todo (t5)
        # was dropped, under a note that only spoke of done/idea.
        code, out, err = run('tasks', '-p', 'p2', '--status', 'todo,done', '--fields', '_id')
        self.assertEqual((code, out.split()), (0, ['t5']))
        self.assertIn('Beta shared', err)
        code, out, err = run('tasks', '-p', 'p2', '--all', '--fields', '_id')
        self.assertEqual(sorted(out.split()), ['t4', 't5'])
        self.assertIn('Beta shared', err)
        # open statuses only: nothing is missing, so no note
        self.assertEqual(run('tasks', '-p', 'p2', '--fields', '_id')[2], '')

    def test_task_by_id_finds_a_co_members_open_task(self):
        # `pano tasks -p p2` lists t5, `pano task t5` answered "Task not found".
        code, out, _ = run('task', 't5')
        self.assertEqual(code, 0)
        self.assertTrue(out.startswith('t5\ttodo\t-\ttheirs in shared\n'), out)
        # an own task costs no extra call
        Fake.calls = []
        self.assertEqual(run('task', 't1')[0], 0)
        self.assertFalse([c for c in Fake.calls if c[0] == 'tool_tasksByProject'])
        code, out, err = run('task', 't1', 'nope')
        self.assertEqual(code, 1)
        self.assertTrue(out.startswith('t1\t'))
        self.assertIn('Task not found: nope', err)

    def test_due_before_rejects_a_malformed_date(self):
        # Compared as strings, "2026-12-5" let every December deadline through, exit 0.
        for bad in ('2026-12-5', '2026-13-01', 'tomorrow'):
            code, out, err = run('tasks', '--active', '--due-before', bad)
            self.assertEqual((code, out), (2, ''), bad)
            self.assertIn('YYYY-MM-DD', err)

    def test_notes_given_a_note_id_points_to_pano_note(self):
        code, out, err = run('notes', 'JThPWowJya2aJWtae')
        self.assertEqual((code, out), (1, ''))
        self.assertIn('pano note JThPWowJya2aJWtae', err)


if __name__ == '__main__':
    unittest.main(verbosity=1)
