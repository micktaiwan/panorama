// Pure helpers for tools. No Meteor imports here.

import { OPEN_TASK_STATUSES } from '/imports/api/_shared/taskStatus';

export const buildTasksSelector = (search = {}) => {
  const selector = {};
  if (search && typeof search.projectId === 'string' && search.projectId.trim()) selector.projectId = search.projectId.trim();
  if (search && typeof search.status === 'string' && search.status.trim()) selector.status = search.status.trim();
  if (search && typeof search.dueBefore === 'string' && search.dueBefore.trim()) {
    const dt = new Date(search.dueBefore);
    if (!Number.isNaN(dt.getTime())) {
      // Match either a Date field or a string YYYY-MM-DD field
      const ymd = dt.toISOString().slice(0, 10);
      selector.$or = [
        { deadline: { $lte: dt } },
        { deadline: { $lte: ymd } }
      ];
    }
  }
  return selector;
};

export const mapToolCallsForChatCompletions = (toolCalls, toolResults) => {
  const shortenId = (id) => {
    const s = String(id || 'call_0');
    return s.length > 40 ? s.slice(0, 40) : s;
  };
  const mappedCalls = (toolCalls || []).map(tc => ({
    origId: tc.id || 'call_0',
    id: shortenId(tc.id || 'call_0'),
    name: tc.name,
    args: JSON.stringify(tc.arguments || {})
  }));
  const idMap = new Map(mappedCalls.map(c => [c.origId, c.id]));
  const assistantToolCallMsg = {
    role: 'assistant',
    tool_calls: mappedCalls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args } }))
  };
  const toolMsgs = (toolResults || []).map(tr => ({ role: 'tool', tool_call_id: idMap.get(tr.tool_call_id) || mappedCalls[0]?.id || 'call_0', content: tr.output || '{}' }));
  return { assistantToolCallMsg, toolMsgs };
};

// Additional tool helper builders (pure)
export const buildOverdueSelector = (nowIso) => {
  const d = new Date(nowIso || new Date().toISOString());
  if (Number.isNaN(d.getTime())) return { status: { $nin: ['done', 'idea'] } };
  const ymd = d.toISOString().slice(0, 10);
  return { status: { $nin: ['done', 'idea'] }, $or: [ { deadline: { $lte: d } }, { deadline: { $lte: ymd } } ] };
};

export const buildByProjectSelector = (projectId) => {
  const id = String(projectId || '').trim();
  const sel = id ? { projectId: id } : {};
  return { ...sel, status: { $nin: ['done', 'idea'] } };
};

export const buildFilterSelector = (filters = {}) => {
  const sel = {};
  if (filters.projectId) sel.projectId = String(filters.projectId).trim();
  if (filters.status) sel.status = String(filters.status).trim();
  if (filters.tag) sel.tags = String(filters.tag).trim();
  if (typeof filters.important !== 'undefined') {
    const v = (typeof filters.important === 'string') ? filters.important.trim().toLowerCase() : filters.important;
    if (v === true || v === 'true' || v === '1') sel.isImportant = true;
    if (v === false || v === 'false' || v === '0') sel.isImportant = false;
  }
  if (typeof filters.urgent !== 'undefined') {
    const v = (typeof filters.urgent === 'string') ? filters.urgent.trim().toLowerCase() : filters.urgent;
    if (v === true || v === 'true' || v === '1') sel.isUrgent = true;
    if (v === false || v === 'false' || v === '0') sel.isUrgent = false;
  }
  // Add dueBefore filtering (merged from buildTasksSelector)
  if (filters && typeof filters.dueBefore === 'string' && filters.dueBefore.trim()) {
    const dt = new Date(filters.dueBefore);
    if (!Number.isNaN(dt.getTime())) {
      // Match either a Date field or a string YYYY-MM-DD field
      const ymd = dt.toISOString().slice(0, 10);
      sel.$or = [
        { deadline: { $lte: dt } },
        { deadline: { $lte: ymd } }
      ];
    }
  }
  const ids = (Array.isArray(filters.ids) ? filters.ids : (typeof filters.ids === 'string' ? [filters.ids] : []))
    .map(id => String(id).trim()).filter(Boolean);
  if (ids.length) sel._id = { $in: ids };
  const q = typeof filters.q === 'string' ? filters.q.trim() : '';
  if (q) {
    const rx = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    const textClause = { $or: [{ title: rx }, { notes: rx }] };
    // dueBefore already owns $or: combine both with $and so neither overwrites the other
    if (sel.$or) {
      sel.$and = [{ $or: sel.$or }, textClause];
      delete sel.$or;
    } else {
      sel.$or = textClause.$or;
    }
  }
  return sel;
};

// Build a selector to find projects by name (case-insensitive partial match; trims input).
// Uses a case-insensitive regex to find projects containing the search term anywhere in the name.
// For accent-insensitive needs, consider storing a normalizedName field.
export const buildProjectByNameSelector = (rawName) => {
  const name = String(rawName || '').trim();
  if (!name) return {};
  // Escape regex special chars in user-provided name
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return { name: { $regex: escaped, $options: 'i' } };
};

// Generic path resolver for {var:'path'} syntax
const resolveVariable = (value, memory) => {
  if (typeof value === 'object' && value !== null && value.var) {
    const path = String(value.var).split('.');
    let current = memory;
    for (const segment of path) {
      if (!current || typeof current !== 'object') return undefined;
      current = current[segment];
    }
    return current;
  }
  return value;
};

// Generic binding helper: inject arguments from memory when missing
// Supports {var:'ids.projectId'} syntax and legacy memory.projectId fallback
export const bindArgsWithMemory = (toolName, rawArgs, memory) => {
  const args = { ...(rawArgs || {}) };
  const mem = memory || {};

  // Process all args for variable resolution
  Object.keys(args).forEach(key => {
    args[key] = resolveVariable(args[key], mem);
  });

  // Generic fallbacks for common missing arguments
  if (toolName === 'tool_tasksByProject' && !args.projectId) {
    args.projectId = mem.ids?.projectId || mem.projectId;
  }
  if (toolName === 'tool_notesByProject' && !args.projectId) {
    args.projectId = mem.ids?.projectId || mem.projectId;
  }
  if (toolName === 'tool_noteSessionsByProject' && !args.projectId) {
    args.projectId = mem.ids?.projectId || mem.projectId;
  }
  if (toolName === 'tool_noteLinesBySession' && !args.sessionId) {
    args.sessionId = mem.ids?.sessionId || mem.sessionId;
  }
  if (toolName === 'tool_linksByProject' && !args.projectId) {
    args.projectId = mem.ids?.projectId || mem.projectId;
  }
  if (toolName === 'tool_filesByProject' && !args.projectId) {
    args.projectId = mem.ids?.projectId || mem.projectId;
  }
  if (toolName === 'tool_semanticSearch') {
    // Check if query is missing or empty string
    const queryStr = String(args.query || '').trim();
    if (!queryStr && mem.params?.userQuery) {
      args.query = mem.params.userQuery;
    }
  }
  return args;
};

// Cap tool-calls list to a maximum length (default 5)
export const capToolCalls = (toolCalls, max = 5) => {
  const arr = Array.isArray(toolCalls) ? toolCalls : [];
  const m = Number(max);
  const limit = Number.isFinite(m) && m > 0 ? m : 5;
  return arr.slice(0, limit);
};

// Evaluate artifact-based stop conditions with dot-path and basic wildcards
export const evaluateStopWhen = (have, memory) => {
  if (!Array.isArray(have) || have.length === 0) return false;
  const mem = memory || {};
  const getPath = (obj, path) => {
    const parts = String(path || '').split('.');
    let cur = obj;
    for (let i = 0; i < parts.length; i += 1) {
      const k = parts[i];
      if (!cur || typeof cur !== 'object') return undefined;
      cur = cur[k];
    }
    return cur;
  };
  const checkOne = (expr) => {
    const key = String(expr || '').trim();
    if (!key) return false;
    if (key === 'lists.*') {
      const lists = mem.lists || {};
      return Object.values(lists).some((v) => Array.isArray(v) && v.length > 0);
    }
    if (key.startsWith('lists.')) {
      const arr = getPath(mem, key);
      return Array.isArray(arr) && arr.length > 0;
    }
    if (key === 'entities.*') {
      const ents = mem.entities || {};
      return Object.values(ents).some((v) => !!v);
    }
    if (key.startsWith('entities.')) {
      return !!getPath(mem, key);
    }
    if (key === 'ids.*') {
      const ids = mem.ids || {};
      return Object.values(ids).some((v) => !!v);
    }
    if (key.startsWith('ids.')) {
      return !!getPath(mem, key);
    }
    return !!getPath(mem, key);
  };
  return have.every(checkOne);
};

// Generic registry: allowed fields per collection for read-only queries
export const FIELD_ALLOWLIST = {
  tasks: ['_id', 'title', 'status', 'deadline', 'projectId', 'isUrgent', 'isImportant', 'tags', 'createdAt', 'updatedAt', 'notes', 'source', 'author'],
  projects: ['_id', 'name', 'description', 'createdAt', 'updatedAt'],
  notes: ['_id', 'projectId', 'title', 'content', 'createdAt', 'updatedAt', 'claudeProjectId'],
  noteSessions: ['_id', 'projectId', 'name', 'createdAt', 'updatedAt'],
  noteLines: ['_id', 'sessionId', 'content', 'createdAt', 'updatedAt'],
  links: ['_id', 'projectId', 'name', 'url', 'createdAt', 'updatedAt'],
  people: ['_id', 'name', 'lastName', 'createdAt', 'updatedAt', 'role', 'teamId', 'email', 'left', 'contactOnly', 'subteam', 'arrivalDate'],
  teams: ['_id', 'name', 'createdAt', 'updatedAt'],
  files: ['_id', 'projectId', 'name', 'createdAt', 'updatedAt', 'storedFileName', 'size', 'mimeType'],
  alarms: ['_id', 'title', 'enabled', 'when', 'createdAt', 'updatedAt', 'recurrence', 'snoozedUntilAt', 'nextTriggerAt'],
  userLogs: ['_id', 'content', 'createdAt'],
  emails: ['_id', 'id', 'threadId', 'from', 'to', 'subject', 'snippet', 'body', 'gmailDate', 'labelIds', 'createdAt'],
  notionIntegrations: ['_id', 'name', 'databaseId', 'description', 'filters', 'ownerMapping', 'pageSize', 'enabled', 'lastSyncAt', 'syncInProgress', 'syncProgress', 'syncCancelRequested', 'createdAt'],
  notionTickets: ['_id', 'integrationId', 'notionId', 'id', 'title', 'owners', 'age', 'priority', 'lifecycle', 'nextStep', 'url', 'syncedAt', 'createdAt', 'updatedAt']
};

// Map collection name to lists.* memory key
export const getListKeyForCollection = (collection) => {
  const c = String(collection || '').trim();
  const map = {
    tasks: 'tasks',
    projects: 'projects',
    notes: 'notes',
    noteSessions: 'noteSessions',
    noteLines: 'noteLines',
    links: 'links',
    people: 'people',
    teams: 'teams',
    files: 'files',
    alarms: 'alarms',
    userLogs: 'userLogs',
    emails: 'emails',
    mcpServers: 'mcpServers',
    notionIntegrations: 'notionIntegrations',
    notionTickets: 'notionTickets'
  };
  return map[c] || c;
};

// Compile a safe where object (mini-DSL) into a Mongo selector using allowlist
// Supported ops: eq, ne, lt, lte, gt, gte, in, nin, and/or (arrays)
const WHERE_OPS = ['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'in', 'nin'];
export const compileWhere = (collection, where = {}) => {
  const allowed = FIELD_ALLOWLIST[String(collection)];
  const isAllowedField = (f) => Array.isArray(allowed) && allowed.includes(String(f));

  // Helper to convert date values to Date objects for MongoDB comparison
  const convertDateValue = (value) => {
    // Handle { $date: "ISO string" } format (JSON Extended)
    if (value && typeof value === 'object' && value.$date) {
      const d = new Date(value.$date);
      return Number.isNaN(d.getTime()) ? value : d;
    }
    // Handle ISO string format
    if (typeof value === 'string') {
      const d = new Date(value);
      // Only convert if it's a valid date string (ISO 8601)
      if (!Number.isNaN(d.getTime()) && value.match(/^\d{4}-\d{2}-\d{2}T/)) {
        return d;
      }
    }
    return value;
  };

  // Date fields that should have their values converted to Date objects
  const dateFields = ['createdAt', 'updatedAt', 'deadline', 'when', 'snoozedUntilAt', 'arrivalDate'];

  const compileNode = (node) => {
    if (!node || typeof node !== 'object') return {};
    const sel = {};
    // Logical operators
    if (Array.isArray(node.and)) {
      sel.$and = node.and.map(compileNode).filter(Boolean);
    }
    if (Array.isArray(node.or)) {
      sel.$or = node.or.map(compileNode).filter(Boolean);
    }
    // Field comparisons
    Object.keys(node).forEach((k) => {
      if (k === 'and' || k === 'or') return;
      if (!isAllowedField(k)) {
        throw new Error(`Unknown where field "${k}" for collection "${collection}". Allowed: ${(allowed || []).join(', ') || '(unknown collection)'}`);
      }
      const v = node[k];
      const isDateField = dateFields.includes(k);

      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const ops = {};
        const badOps = Object.keys(v).filter(o => !WHERE_OPS.includes(o) && !(o === '$date' && isDateField));
        if (badOps.length > 0) {
          throw new Error(`Unknown where operator(s) on "${k}": ${badOps.join(', ')}. Use ${WHERE_OPS.join(', ')} without a "$" prefix, e.g. {"${k}": {"in": [...]}}`);
        }
        if (Object.hasOwn(v, 'eq')) ops.$eq = isDateField ? convertDateValue(v.eq) : v.eq;
        if (Object.hasOwn(v, 'ne')) ops.$ne = isDateField ? convertDateValue(v.ne) : v.ne;
        if (Object.hasOwn(v, 'lt')) ops.$lt = isDateField ? convertDateValue(v.lt) : v.lt;
        if (Object.hasOwn(v, 'lte')) ops.$lte = isDateField ? convertDateValue(v.lte) : v.lte;
        if (Object.hasOwn(v, 'gt')) ops.$gt = isDateField ? convertDateValue(v.gt) : v.gt;
        if (Object.hasOwn(v, 'gte')) ops.$gte = isDateField ? convertDateValue(v.gte) : v.gte;
        if (Object.hasOwn(v, 'in')) ops.$in = Array.isArray(v.in) ? v.in : [v.in];
        if (Object.hasOwn(v, 'nin')) ops.$nin = Array.isArray(v.nin) ? v.nin : [v.nin];
        if (Object.keys(ops).length > 0) sel[k] = ops;
      } else {
        sel[k] = isDateField ? convertDateValue(v) : v;
      }
    });
    return sel;
  };
  return compileNode(where);
};

/**
 * Common pre-configured queries for frequent operations
 * Use these to avoid repeating complex query logic
 *
 * Usage:
 *   const query = COMMON_QUERIES.tasksWithDeadline;
 *   // or
 *   const query = getCommonQuery('tasksWithDeadline');
 */
export const COMMON_QUERIES = {
  // Tasks with deadline (sorted by deadline ascending)
  tasksWithDeadline: {
    where: {
      and: [
        { status: { in: OPEN_TASK_STATUSES } },
        { deadline: { ne: null } }
      ]
    },
    sort: { deadline: 1 }
  },

  // Urgent tasks (not done)
  urgentTasks: {
    where: {
      and: [
        { status: { nin: ['done', 'idea'] } },
        { isUrgent: { eq: true } }
      ]
    }
  },

  // Important tasks (not done)
  importantTasks: {
    where: {
      and: [
        { status: { nin: ['done', 'idea'] } },
        { isImportant: { eq: true } }
      ]
    }
  },

  // Overdue tasks (deadline passed)
  overdueTasks: {
    where: {
      and: [
        { status: { nin: ['done', 'idea'] } },
        { deadline: { lt: new Date().toISOString() } }
      ]
    },
    sort: { deadline: 1 }
  },

  // Todo tasks (status = todo)
  todoTasks: {
    where: {
      status: { eq: 'todo' }
    }
  },

  // In progress tasks
  inProgressTasks: {
    where: {
      status: { eq: 'in_progress' }
    }
  },

  // Active tasks (todo, in_progress or testing)
  activeTasks: {
    where: {
      status: { in: OPEN_TASK_STATUSES }
    }
  },

  // Tasks waiting for validation
  testingTasks: {
    where: {
      status: { eq: 'testing' }
    }
  },

  // Notes: most recently updated across all projects
  recentNotes: {
    collection: 'notes',
    where: {},
    sort: { updatedAt: -1 },
    limit: 20
  }
};

/**
 * Get a common query by name
 *
 * @param {string} queryName - Name of the common query
 * @returns {object|null} Query object with where and optional sort, or null if not found
 *
 * @example
 * const query = getCommonQuery('tasksWithDeadline');
 * if (query) {
 *   const cursor = TasksCollection.find(compileWhere('tasks', query.where));
 * }
 */
export const getCommonQuery = (queryName) => {
  return COMMON_QUERIES[queryName] || null;
};

/**
 * Collapse vector-search hits to one per document.
 *
 * A long note is indexed as several chunks, so a raw search returns the same
 * document once per matching chunk and a handful of documents can fill every
 * result slot. Keep the best score per (kind, docId), best first, and cut to
 * `limit`. Hits without a payload docId are dropped: nothing can be read from
 * them anyway.
 *
 * @param {Array<{score: number, payload: {kind: string, docId: string}}>} items
 * @param {number} limit
 * @returns {Array<object>} at most `limit` hits, one per document
 */
export const dedupeSearchHits = (items = [], limit = 20) => {
  const best = new Map();
  for (const it of items || []) {
    const payload = it?.payload || {};
    if (!payload.docId) continue;
    const key = `${payload.kind}:${payload.docId}`;
    const kept = best.get(key);
    if (!kept || (it?.score || 0) > (kept?.score || 0)) best.set(key, it);
  }
  return [...best.values()]
    .sort((a, b) => (b?.score || 0) - (a?.score || 0))
    .slice(0, Math.max(1, limit));
};
