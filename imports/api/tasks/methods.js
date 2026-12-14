import { Meteor } from 'meteor/meteor';
import { check, Match } from 'meteor/check';
import { TasksCollection, NOT_DELETED } from './collections';
import { ProjectsCollection } from '/imports/api/projects/collections';
import { ensureLoggedIn, ensureProjectAccess } from '/imports/api/_shared/auth';
import { taskStatusRank, CLOSED_TASK_STATUSES } from '/imports/api/_shared/taskStatus';

// Normalize short text fields
// Normalize free-text tags: array of non-empty trimmed strings, deduped
// case-insensitively while keeping the first-seen casing. Returns [] for
// non-array input so callers can decide to store or unset.
const normalizeTags = (input) => {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const t = raw.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
};

const sanitizeTaskDoc = (input) => {
  const out = { ...input };
  if (typeof out.title === 'string') out.title = out.title.trim();
  if (Object.prototype.hasOwnProperty.call(out, 'tags')) {
    const tags = normalizeTags(out.tags);
    if (tags.length > 0) out.tags = tags; else delete out.tags;
  }
  if (typeof out.status === 'string') out.status = out.status.trim();
  if (typeof out.priorityRank !== 'undefined') {
    const n = Number(out.priorityRank);
    out.priorityRank = Number.isFinite(n) ? n : undefined;
  }
  if (Object.prototype.hasOwnProperty.call(out, 'isUrgent')) {
    out.isUrgent = Boolean(out.isUrgent);
  }
  if (Object.prototype.hasOwnProperty.call(out, 'isImportant')) {
    out.isImportant = Boolean(out.isImportant);
  }
  return out;
};

// Resolve the set of user ids a task may be assigned to.
// With a project: its members. Without a project: only the owner.
const allowedAssigneeIds = async (projectId, ownerId) => {
  if (!projectId) return [String(ownerId)];
  const project = await ProjectsCollection.findOneAsync(String(projectId), { fields: { memberIds: 1 } });
  const ids = Array.isArray(project?.memberIds) ? project.memberIds.map(String) : [];
  return ids.length > 0 ? ids : [String(ownerId)];
};

Meteor.methods({
  async 'tasks.insert'(doc) {
    check(doc, Object);
    ensureLoggedIn(this.userId);
    const now = new Date();
    const sanitized = sanitizeTaskDoc(doc);
    // Who created the task: 'UI Pano' from the app, the skill / agent / session name otherwise.
    // Required so the task backlog can be traced back to what fills it.
    if (typeof sanitized.author !== 'string' || !sanitized.author.trim()) {
      throw new Meteor.Error('author-required', "author is required: 'UI Pano' from the app, else the skill, agent or session creating the task");
    }
    sanitized.author = sanitized.author.trim();
    // Verify membership of the target project
    if (sanitized.projectId) {
      await ensureProjectAccess(sanitized.projectId, this.userId);
    }
    // If a project is provided, shift existing open tasks down and insert new task at rank 0
    if (sanitized.projectId) {
      const projectId = String(sanitized.projectId);
      const openSelector = {
        projectId,
        userId: this.userId,
        ...NOT_DELETED,
        $or: [ { status: { $exists: false } }, { status: { $nin: CLOSED_TASK_STATUSES } } ]
      };
      // Shift all open tasks down by 1 in a single multi-update, then insert at rank 0
      await TasksCollection.updateAsync(openSelector, { $inc: { priorityRank: 1 } }, { multi: true });
      sanitized.priorityRank = 0;
    }
    // Optional assignee: must be a member of the target project (or the owner when no project)
    if (Object.prototype.hasOwnProperty.call(sanitized, 'assigneeId')) {
      if (!sanitized.assigneeId) {
        delete sanitized.assigneeId;
      } else {
        const allowed = await allowedAssigneeIds(sanitized.projectId, this.userId);
        if (!allowed.includes(String(sanitized.assigneeId))) {
          throw new Meteor.Error('invalid-assignee', 'Assignee must be a member of the project');
        }
        sanitized.assigneeId = String(sanitized.assigneeId);
      }
    }
    // Duplicate guard for userLog provenance
    if (doc?.source && doc.source.kind === 'userLog' && Array.isArray(doc.source.logEntryIds) && doc.source.logEntryIds.length > 0) {
      const logIds = doc.source.logEntryIds.map(String);
      const existing = await TasksCollection.findOneAsync({ 'source.kind': 'userLog', 'source.logEntryIds': { $in: logIds } }, { fields: { _id: 1 } });
      if (existing) {
        throw new Meteor.Error('duplicate-task', 'A task already exists for at least one of these journal entries');
      }
    }
    const _id = await TasksCollection.insertAsync({
      status: doc.status || 'todo',
      statusChangedAt: now,
      ...sanitized,
      userId: this.userId,
      isUrgent: Boolean(sanitized.isUrgent),
      isImportant: Boolean(sanitized.isImportant),
      // Provenance link (optional): { kind: 'userLog', logEntryIds: [], createdAt, windowHours }
      source: (doc?.source && doc.source.kind === 'userLog' && Array.isArray(doc.source.logEntryIds))
        ? { kind: 'userLog', logEntryIds: doc.source.logEntryIds.slice(0, 20), createdAt: now, windowHours: Number(doc.source.windowHours) || undefined }
        : undefined,
      createdAt: now,
      updatedAt: now
    });
    if (doc.projectId) {
      await ProjectsCollection.updateAsync(doc.projectId, { $set: { updatedAt: new Date() } });
    }
    let vectorError;
    try {
      const { upsertDoc } = await import('/imports/api/search/vectorStore.js');
      const text = `${sanitized.title || ''} ${sanitized.notes || ''} ${(sanitized.tags || []).join(' ')}`.trim();
      await upsertDoc({ kind: 'task', id: _id, text, projectId: sanitized.projectId || null, userId: this.userId });
    } catch (e) {
      console.error('[search][tasks.insert] upsert failed', e);
      // Always carry insertedId: a caller (tool_createTask) needs the id of the saved task,
      // and vectorStore's own Meteor.Error would otherwise be rethrown without it.
      vectorError = new Meteor.Error('vectorization-failed', 'Search indexing failed, but your task was saved.', { insertedId: _id, cause: e?.reason || e?.message });
    }
    if (vectorError) throw vectorError;
    return _id;
  },
  async 'tasks.update'(taskId, modifier) {
    check(taskId, String);
    check(modifier, Object);
    ensureLoggedIn(this.userId);
    const task = await TasksCollection.findOneAsync(taskId);
    if (!task) throw new Meteor.Error('not-found', 'Task not found');
    if (task.deletedAt) throw new Meteor.Error('task-deleted', 'This task is in the trash. Restore it first.');
    if (task.projectId) {
      await ensureProjectAccess(task.projectId, this.userId);
    } else if (task.userId !== this.userId) {
      throw new Meteor.Error('not-found', 'Task not found');
    }
    const set = { ...sanitizeTaskDoc(modifier), updatedAt: new Date() };
    const unset = {};
    // Optional tags: clear when empty, otherwise store the normalized array
    if (Object.prototype.hasOwnProperty.call(modifier, 'tags')) {
      const tags = normalizeTags(modifier.tags);
      if (tags.length === 0) { delete set.tags; unset.tags = 1; } else { set.tags = tags; }
    }
    // Optional assignee: clear when empty, otherwise validate project membership
    if (Object.prototype.hasOwnProperty.call(modifier, 'assigneeId')) {
      if (!modifier.assigneeId) {
        delete set.assigneeId;
        unset.assigneeId = 1;
      } else {
        const allowed = await allowedAssigneeIds(task.projectId, task.userId);
        if (!allowed.includes(String(modifier.assigneeId))) {
          throw new Meteor.Error('invalid-assignee', 'Assignee must be a member of the project');
        }
        set.assigneeId = String(modifier.assigneeId);
      }
    }
    if (Object.prototype.hasOwnProperty.call(modifier, 'status')) {
      const nextStatus = modifier.status;
      if (!task || task.status !== nextStatus) {
        set.statusChangedAt = new Date();
        if (task && task.doneAt) {
          unset.doneAt = 1; // clean legacy field if present
        }
      }
    }
    const modifierDoc = Object.keys(unset).length > 0 ? { $set: set, $unset: unset } : { $set: set };
    const res = await TasksCollection.updateAsync(taskId, modifierDoc);
    if (task && task.projectId) {
      await ProjectsCollection.updateAsync(task.projectId, { $set: { updatedAt: new Date() } });
    }
    // Only re-index in vector store when searchable fields change
    let vectorError;
    const shouldReindex = Object.hasOwn(modifier, 'title') || Object.hasOwn(modifier, 'notes') || Object.hasOwn(modifier, 'projectId') || Object.hasOwn(modifier, 'tags');
    if (shouldReindex) {
      try {
        const next = await TasksCollection.findOneAsync(taskId, { fields: { title: 1, notes: 1, projectId: 1, tags: 1 } });
        const text = `${next?.title || ''} ${next?.notes || ''} ${(next?.tags || []).join(' ')}`.trim();
        const { upsertDoc } = await import('/imports/api/search/vectorStore.js');
        await upsertDoc({ kind: 'task', id: taskId, text, projectId: next && next.projectId, userId: this.userId });
      } catch (e) {
        console.error('[search][tasks.update] upsert failed', e);
        vectorError = new Meteor.Error('vectorization-failed', 'Search indexing failed, but your change was saved.', { cause: e?.reason || e?.message });
      }
    }
    if (vectorError) throw vectorError;
    return res;
  },
  // Snooze a task until a given date: it leaves the main list and shows up in
  // the "Snoozed" section until then. Pass null to wake it up immediately.
  async 'tasks.snooze'(taskId, until) {
    check(taskId, String);
    check(until, Match.OneOf(Date, null));
    ensureLoggedIn(this.userId);
    const task = await TasksCollection.findOneAsync(taskId);
    if (!task) throw new Meteor.Error('not-found', 'Task not found');
    if (task.projectId) {
      await ensureProjectAccess(task.projectId, this.userId);
    } else if (task.userId !== this.userId) {
      throw new Meteor.Error('not-found', 'Task not found');
    }
    const modifier = until
      ? { $set: { snoozedUntil: until, updatedAt: new Date() } }
      : { $set: { updatedAt: new Date() }, $unset: { snoozedUntil: 1 } };
    return TasksCollection.updateAsync(taskId, modifier);
  },
  // Removed legacy setDone/unsetDone methods
  // Soft delete: the task leaves every list right away but stays in the
  // database for TRASH_RETENTION_DAYS. The cron purge does the real removal.
  async 'tasks.remove'(taskId) {
    check(taskId, String);
    ensureLoggedIn(this.userId);
    const task = await TasksCollection.findOneAsync(taskId);
    if (!task) throw new Meteor.Error('not-found', 'Task not found');
    if (task.projectId) {
      await ensureProjectAccess(task.projectId, this.userId);
    } else if (task.userId !== this.userId) {
      throw new Meteor.Error('not-found', 'Task not found');
    }
    if (task.deletedAt) return 0; // already in the trash, nothing to do
    const res = await TasksCollection.updateAsync(taskId, {
      $set: { deletedAt: new Date(), deletedBy: this.userId, updatedAt: new Date() }
    });
    // Drop it from semantic search immediately: a trashed task must not surface
    // in results. tasks.restore re-indexes it.
    try { const { deleteDoc } = await import('/imports/api/search/vectorStore.js'); await deleteDoc('task', taskId); } catch (e) { console.error('[search][tasks.remove] delete failed', e); }
    if (task && task.projectId) {
      await ProjectsCollection.updateAsync(task.projectId, { $set: { updatedAt: new Date() } });
    }
    return res;
  },
  // Pull a task back out of the trash (before the cron purge removed it).
  async 'tasks.restore'(taskId) {
    check(taskId, String);
    ensureLoggedIn(this.userId);
    const task = await TasksCollection.findOneAsync(taskId);
    if (!task) throw new Meteor.Error('not-found', 'Task not found');
    if (task.projectId) {
      await ensureProjectAccess(task.projectId, this.userId);
    } else if (task.userId !== this.userId) {
      throw new Meteor.Error('not-found', 'Task not found');
    }
    if (!task.deletedAt) return 0;
    const res = await TasksCollection.updateAsync(taskId, {
      $set: { updatedAt: new Date() },
      $unset: { deletedAt: 1, deletedBy: 1 }
    });
    let vectorError;
    try {
      const { upsertDoc } = await import('/imports/api/search/vectorStore.js');
      const text = `${task.title || ''} ${task.notes || ''} ${(task.tags || []).join(' ')}`.trim();
      await upsertDoc({ kind: 'task', id: taskId, text, projectId: task.projectId || null, userId: task.userId });
    } catch (e) {
      console.error('[search][tasks.restore] upsert failed', e);
      vectorError = e instanceof Meteor.Error ? e : new Meteor.Error('vectorization-failed', 'Search indexing failed, but your task was restored.');
    }
    if (task.projectId) {
      await ProjectsCollection.updateAsync(task.projectId, { $set: { updatedAt: new Date() } });
    }
    if (vectorError) throw vectorError;
    return res;
  },
  async 'tasks.promoteToTop'(taskId) {
    check(taskId, String);
    ensureLoggedIn(this.userId);
    const task = await TasksCollection.findOneAsync(taskId);
    if (!task) throw new Meteor.Error('not-found', 'Task not found');
    if (task.projectId) {
      await ensureProjectAccess(task.projectId, this.userId);
    } else if (task.userId !== this.userId) {
      throw new Meteor.Error('not-found', 'Task not found');
    }

    // Get all open tasks for THIS USER sorted by current priorityRank
    const globalOpenSelector = {
      userId: this.userId,
      ...NOT_DELETED,
      $or: [ { status: { $exists: false } }, { status: { $nin: CLOSED_TASK_STATUSES } } ]
    };
    
    const allOpenTasks = await TasksCollection.find(globalOpenSelector).fetchAsync();
    
    // Sort using the original logic: deadline -> status -> priorityRank -> createdAt
    const toTime = (d) => (d ? new Date(d).getTime() : Number.POSITIVE_INFINITY);
    const statusRank = taskStatusRank;

    allOpenTasks.sort((a, b) => {
      const ad = toTime(a.deadline);
      const bd = toTime(b.deadline);
      if (ad !== bd) return ad - bd; // earlier deadlines first
      
      const as = statusRank(a.status || 'todo');
      const bs = statusRank(b.status || 'todo');
      if (as !== bs) return as - bs; // in_progress before others
      
      const ar = Number.isFinite(a.priorityRank) ? a.priorityRank : Number.POSITIVE_INFINITY;
      const br = Number.isFinite(b.priorityRank) ? b.priorityRank : Number.POSITIVE_INFINITY;
      if (ar !== br) return ar - br; // lower priorityRank first
      
      const ac = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bc = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return ac - bc; // earlier created first
    });
    
    // Set target task to rank 0 first
    await TasksCollection.updateAsync(taskId, { 
      $set: { priorityRank: 0, updatedAt: new Date() } 
    });
    
    // Now sort again with the updated rank
    allOpenTasks.forEach(t => {
      if (t._id === taskId) {
        t.priorityRank = 0; // Update the local copy
      }
    });
    
    // Re-sort with the new rank
    allOpenTasks.sort((a, b) => {
      const ad = toTime(a.deadline);
      const bd = toTime(b.deadline);
      if (ad !== bd) return ad - bd;
      
      const as = statusRank(a.status || 'todo');
      const bs = statusRank(b.status || 'todo');
      if (as !== bs) return as - bs;
      
      const ar = Number.isFinite(a.priorityRank) ? a.priorityRank : Number.POSITIVE_INFINITY;
      const br = Number.isFinite(b.priorityRank) ? b.priorityRank : Number.POSITIVE_INFINITY;
      if (ar !== br) return ar - br;
      
      const ac = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bc = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return ac - bc;
    });
    
    // Recalculate ranks based on the final sorted order
    const updates = allOpenTasks.map((t, index) => 
      TasksCollection.updateAsync(t._id, { 
        $set: { priorityRank: index, updatedAt: new Date() } 
      })
    );
    
    // Execute all updates
    await Promise.all(updates);
    
    // Update project timestamp if task belongs to a project
    if (task.projectId) {
      await ProjectsCollection.updateAsync(task.projectId, { $set: { updatedAt: new Date() } });
    }
    
    return true;
  }
  
});


