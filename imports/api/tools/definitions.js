// Tool definitions in OpenAI function calling format
// Used by both Chat (Claude SDK) and MCP server
import { TASK_STATUSES } from '/imports/api/_shared/taskStatus';

const TASK_STATUS_LIST = TASK_STATUSES.join(', ');

export const TOOL_DEFINITIONS = [
  {
    type: 'function',
    name: 'tool_listTools',
    description: 'List all available tools with their descriptions and parameters. Use when the user asks about available tools, capabilities, or what the assistant can do.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {}
    }
  },
  {
    type: 'function',
    name: 'tool_tasksByProject',
    description: 'Return non-completed tasks for a specific project. Use when the user mentions a project or asks for tasks within a project.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        projectId: { type: 'string' },
        compact: { type: 'boolean', description: 'Omit the notes field (it dominates the payload). Use it for listings, then read a task by id when needed' },
        limit: { type: 'integer', minimum: 1, description: 'Return at most this many tasks; total still reports the full match count' }
      },
      required: ['projectId']
    }
  },
  {
    type: 'function',
    name: 'tool_tasksFilter',
    description: 'List and filter tasks by any combination of: deadline, status, project, tags, urgency, importance. Examples: {} (all tasks), {dueBefore:"2025-01-30"} (due before date), {important:true} (important only), {urgent:true,projectId:"abc"} (urgent in project), {status:"done"} (completed), {tag:"home"} (tagged home), {dueBefore:"2025-01-27",urgent:true} (due soon and urgent), {q:"invoice",compact:true} (title or notes contain invoice), {ids:["abc"]} (read by id). Only tasks you created: tasks of co-members in shared projects come from tool_tasksByProject. Leave empty for no filtering (unscoped calls return every note in full: pass compact:true and/or limit).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        dueBefore: { type: 'string', description: 'ISO date/time upper bound for deadline - returns tasks with deadline <= this date' },
        status: { type: 'string', enum: TASK_STATUSES, description: `Task status to filter (${TASK_STATUS_LIST})` },
        tag: { type: 'string', description: 'Tag value to filter' },
        projectId: { type: 'string', description: 'Optional project id to scope the filter' },
        important: { type: 'boolean', description: 'Filter by importance flag (true for important tasks only)' },
        urgent: { type: 'boolean', description: 'Filter by urgency flag (true for urgent tasks only)' },
        q: { type: 'string', description: 'Case-insensitive substring searched in the title and the notes, e.g. {q:"invoice", compact:true}' },
        ids: { type: 'array', items: { type: 'string' }, description: 'Read these tasks by id, e.g. {ids:["abc","def"]}' },
        compact: { type: 'boolean', description: 'Omit the notes field (it dominates the payload: an unscoped call can exceed 400 KB). Use it for listings, then read the tasks you need with {ids:["<id>"]}' },
        limit: { type: 'integer', minimum: 1, description: 'Return at most this many tasks; total still reports the full match count' }
      }
    }
  },
  {
    type: 'function',
    name: 'tool_projectsList',
    description: 'List projects (name, description). Use for project discovery or selection.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {}
    }
  },
  {
    type: 'function',
    name: 'tool_projectByName',
    description: 'Fetch projects by name (case-insensitive, partial match). Returns a list of all matching projects. Use when the user names a project or searches for projects.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', description: 'Project name or search term (case-insensitive partial match)' }
      },
      required: ['name']
    }
  },
  {
    type: 'function',
    name: 'tool_createProject',
    description: 'Create a new project with a name and optional description.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', description: 'Project name (required)' },
        description: { type: 'string', description: 'Project description (optional)' },
        status: { type: 'string', description: 'Project status (optional, e.g., active, archived)' }
      },
      required: ['name']
    }
  },
  {
    type: 'function',
    name: 'tool_updateProject',
    description: 'Update a project\'s name, description, or status. Supports partial updates - only pass the fields you want to change. At least one field must be provided.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        projectId: { type: 'string', description: 'Project ID (required)' },
        name: { type: 'string', description: 'New project name (optional)' },
        description: { type: 'string', description: 'New project description (optional)' },
        status: { type: 'string', description: 'New project status (optional, e.g., active, archived)' }
      },
      required: ['projectId']
    }
  },
  {
    type: 'function',
    name: 'tool_projectMembers',
    description: 'List the members of a project (userId, username, email). Use before assigning a task, since assigneeId must be a project member.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        projectId: { type: 'string', description: 'Project ID (required)' }
      },
      required: ['projectId']
    }
  },
  {
    type: 'function',
    name: 'tool_addProjectMember',
    description: 'Add a user to a project by email. The user must already have a Panorama account (see tool_usersList). Only the project owner can add members. Required before a task can be assigned to that user.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        projectId: { type: 'string', description: 'Project ID (required)' },
        email: { type: 'string', description: 'Email address of the user to add (required)' }
      },
      required: ['projectId', 'email']
    }
  },
  {
    type: 'function',
    name: 'tool_removeProjectMember',
    description: 'Remove a member from a project by user id. Only the project owner can remove members, and the owner cannot be removed.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        projectId: { type: 'string', description: 'Project ID (required)' },
        memberId: { type: 'string', description: 'User id of the member to remove (required)' }
      },
      required: ['projectId', 'memberId']
    }
  },
  {
    type: 'function',
    name: 'tool_semanticSearch',
    description: 'Semantic search over workspace items (projects, tasks, notes, links). Returns the best-matching documents, one entry per document (the chunks of a long note are collapsed), with title and optional URL. It matches passages, not exact words or figures: for a keyword, a person or an amount, use tool_notesByTitleOrContent or tool_collectionQuery instead.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: 'User query for semantic retrieval' },
        limit: { type: 'number', description: 'Max documents returned (default 20, max 50)' }
      },
      required: ['query']
    }
  },
  {
    type: 'function',
    name: 'tool_notesByProject',
    description: 'Return notes for a specific project. Use when the user asks about notes or documentation within a project.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        projectId: { type: 'string', description: 'Project id' }
      },
      required: ['projectId']
    }
  },
  {
    type: 'function',
    name: 'tool_noteById',
    description: 'Fetch a single note by ID with full content (title, content, projectId, createdAt, updatedAt). Use when you need to read the content of a specific note and assess its freshness.\n\nThe argument is `noteId`, NOT `id`: listings and search results return a field named `id`, but every Panorama tool takes the id under an entity-suffixed name, so pass that value as `noteId`. Sending `id` fails schema validation before the request is sent.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        noteId: { type: 'string', description: 'Note ID, taken from the `id` field of a note (required)' }
      },
      required: ['noteId']
    }
  },
  {
    type: 'function',
    name: 'tool_notesByTitleOrContent',
    description: 'Search notes by title or content. The search term goes in the `query` parameter, never `keyword`. Case-insensitive exact text match, no semantic search; returns notes with contextual snippets around the term. Use when you need notes containing a specific string, name or amount.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: {
          type: 'string',
          description: 'Search term to look for in note titles or content (parameter name: `query`)'
        },
        wholeWord: {
          type: 'boolean',
          description: 'Match the query as a whole word only (default false). Use for short names: "Tom" would otherwise match "tombe", "automatique".'
        }
      },
      required: ['query']
    }
  },
  {
    type: 'function',
    name: 'tool_noteSessionsByProject',
    description: 'Return note sessions for a specific project. Use when the user asks about note sessions or meeting notes within a project.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        projectId: { type: 'string', description: 'Project id' }
      },
      required: ['projectId']
    }
  },
  {
    type: 'function',
    name: 'tool_noteLinesBySession',
    description: 'Return note lines for a specific note session. Use when the user asks for details or content of a specific note session.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sessionId: { type: 'string', description: 'Note session id' }
      },
      required: ['sessionId']
    }
  },
  {
    type: 'function',
    name: 'tool_linksByProject',
    description: 'Return links for a specific project. Use when the user asks about bookmarks, URLs, or references within a project.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        projectId: { type: 'string', description: 'Project id' }
      },
      required: ['projectId']
    }
  },
  {
    type: 'function',
    name: 'tool_peopleList',
    description: 'List people in the workspace. By default returns active employees with essential fields only. Use search parameter to find specific people.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        teamId: { type: 'string', description: 'Filter by team ID (optional)' },
        includeLeft: { type: 'boolean', description: 'Include people who left the company (default: false)' },
        includeContacts: { type: 'boolean', description: 'Include external contacts (default: false)' },
        includeDetails: { type: 'boolean', description: 'Return all fields instead of essential fields only (default: false). Essential fields: id, name, lastName, role, email, teamId' },
        search: { type: 'string', description: 'Search by name, lastName, or role (case-insensitive partial match)' },
        limit: { type: 'number', description: 'Maximum number of results to return (default: 50, max: 200)' },
        offset: { type: 'number', description: 'Number of results to skip for pagination (default: 0)' }
      }
    }
  },
  {
    type: 'function',
    name: 'tool_createPerson',
    description: 'Create a new person. Use when the user wants to add someone (colleague, contact) to Panorama. Only "name" (first name) is required.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', description: 'First name (required)' },
        lastName: { type: 'string', description: 'Last name (optional)' },
        role: { type: 'string', description: 'Role / job title (optional)' },
        email: { type: 'string', description: 'Email address (optional)' },
        teamId: { type: 'string', description: 'Team ID (optional). Use tool_teamsList to find it' },
        aliases: { type: 'array', items: { type: 'string' }, description: 'Alternative names/nicknames (optional)' },
        githubUsernames: { type: 'array', items: { type: 'string' }, description: 'GitHub login(s) for commit matching — a person can have several (optional)' },
        notes: { type: 'string', description: 'Free-text notes (optional)' },
        left: { type: 'boolean', description: 'Whether the person has left the company (optional, default false)' },
        contactOnly: { type: 'boolean', description: 'Whether the person is an external contact only (optional, default false)' }
      },
      required: ['name']
    }
  },
  {
    type: 'function',
    name: 'tool_updatePerson',
    description: 'Update a person\'s fields (role, name, lastName, email, teamId, etc.). All fields except personId are optional — only pass the fields you want to change.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        personId: { type: 'string', description: 'Person ID (required)' },
        name: { type: 'string', description: 'New first name (optional)' },
        lastName: { type: 'string', description: 'New last name (optional)' },
        role: { type: 'string', description: 'New role (optional)' },
        email: { type: 'string', description: 'New email address (optional)' },
        teamId: { type: 'string', description: 'New team ID, or empty string to unset (optional)' },
        aliases: { type: 'array', items: { type: 'string' }, description: 'Alternative names/nicknames — replaces the whole list (optional)' },
        githubUsernames: { type: 'array', items: { type: 'string' }, description: 'GitHub login(s) — replaces the whole list. A person can have several handles (optional)' },
        notes: { type: 'string', description: 'Free-text notes — OVERWRITES the entire existing notes field. Use notesAppend to add to existing notes without losing them (optional)' },
        notesAppend: { type: 'string', description: 'Text to append to existing notes (separated by a newline) — preserves current notes. Use this instead of notes when adding information (optional)' },
        left: { type: 'boolean', description: 'Whether the person has left (optional)' },
        contactOnly: { type: 'boolean', description: 'Whether the person is an external contact only (optional)' }
      },
      required: ['personId']
    }
  },
  {
    type: 'function',
    name: 'tool_deletePerson',
    description: 'Permanently delete a person. This is for a record that should never have existed — a duplicate, a test entry, a wrong import. Somebody who really worked here and left is NOT deleted: set left:true with tool_updatePerson, because their tasks, notes and history stay meaningful. Refuses when the person is still referenced by staffing rows or situation actors unless force is set, and says how many of each.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        personId: { type: 'string', description: 'Person ID (required). Get it from tool_peopleList.' },
        force: { type: 'boolean', description: 'Delete even though staffing rows or situation actors still point at this person, leaving those rows orphaned. Default false (optional)' }
      },
      required: ['personId']
    }
  },
  {
    type: 'function',
    name: 'tool_personContext',
    description: 'Everything Panorama knows about one person, in a single call: their record, the tasks and notes that mention them, their emails, and the calendar events they take part in. Use when the user asks "what do we have on X", "X is contacting me", or before a meeting with someone.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', description: 'Person name, alias or fragment of it (required unless personId is given)' },
        personId: { type: 'string', description: 'Person id, when already known (optional)' },
        limitPerKind: { type: 'number', description: 'Max items returned per category (default 15, max 50)' },
        sinceDays: { type: 'number', description: 'Only look at emails and events from the last N days (default 365)' }
      }
    }
  },
  {
    type: 'function',
    name: 'tool_teamsList',
    description: 'List all teams in the workspace. Use when the user asks about teams, groups, or organizational structure.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {}
    }
  },
  {
    type: 'function',
    name: 'tool_usersList',
    description: 'List user accounts (id, name, email) reachable by the caller: yourself plus every account sharing at least one project with you. Use to resolve a user id for assigneeId on tool_createTask/tool_updateTask (assigneeId is a Meteor account id, NOT a person from tool_peopleList). The first entry is always yourself.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {}
    }
  },
  {
    type: 'function',
    name: 'tool_filesByProject',
    description: 'Return files for a specific project. Use when the user asks about documents, attachments, or uploaded files within a project.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        projectId: { type: 'string', description: 'Project id' }
      },
      required: ['projectId']
    }
  },
  {
    type: 'function',
    name: 'tool_alarmsList',
    description: 'List alarms (reminders). Use when the user asks about alarms, reminders, or scheduled notifications. Optionally filter by enabled status.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        enabled: { type: 'boolean', description: 'Filter by enabled status (optional)' }
      }
    }
  },
  {
    type: 'function',
    name: 'tool_createAlarm',
    description: 'Create a new alarm/reminder. Use when the user wants to set a reminder or alarm for a specific time.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string', description: 'Title/description of the alarm' },
        nextTriggerAt: { type: 'string', description: 'ISO date string when alarm should trigger (e.g., "2025-10-31T08:00:00")' },
        enabled: { type: 'boolean', description: 'Whether alarm is enabled (default: true)' },
        recurrence: {
          type: 'object',
          description: 'Recurrence settings (optional)',
          properties: {
            type: { type: 'string', enum: ['none', 'daily', 'weekly', 'monthly'], description: 'Recurrence type' },
            daysOfWeek: { type: 'array', items: { type: 'number' }, description: 'Days of week (0=Sunday, 6=Saturday) for weekly recurrence' }
          }
        }
      },
      required: ['title', 'nextTriggerAt']
    }
  },
  {
    type: 'function',
    name: 'tool_collectionQuery',
    description: 'Generic read-only query with sort/limit/select and a validated where DSL. The first choice for any list-style read: "recent notes", "recent tasks", "tasks since X", "people created last week", etc. — before reaching for a more specialized tool. userId scoping is applied automatically (no need to filter by user).\n\nSupported collections: tasks, projects, notes, noteSessions, noteLines, links, people, teams, files, alarms, userLogs, emails, mcpServers, notionIntegrations, notionTickets.\n\nwhere DSL — operators: eq, ne, lt, lte, gt, gte, in, nin, and (array), or (array). Dates accept ISO 8601 strings (auto-converted) on fields: createdAt, updatedAt, deadline, when, snoozedUntilAt, arrivalDate. Unknown fields and operators are rejected with an error (allowlist per collection; no "$" prefix).\n\nExamples:\n• Recent notes across all projects: {collection:"notes", sort:{updatedAt:-1}, limit:20}\n• Notes updated since a date: {collection:"notes", where:{updatedAt:{gt:"2026-01-01T00:00:00Z"}}, sort:{updatedAt:-1}}\n• Recent tasks in a project: {collection:"tasks", where:{projectId:{eq:"abc"}}, sort:{updatedAt:-1}, limit:50}\n• Urgent open tasks: {collection:"tasks", where:{and:[{status:{ne:"done"}},{isUrgent:{eq:true}}]}}\n• People in a team: {collection:"people", where:{teamId:{eq:"xyz"}}, sort:{name:1}}\n\nPre-baked patterns are exposed in COMMON_QUERIES (helpers.js): recentNotes, tasksWithDeadline, urgentTasks, importantTasks, overdueTasks, todoTasks, inProgressTasks, activeTasks.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        collection: { type: 'string', description: 'Collection name. Required. See list in tool description.' },
        where: { type: 'object', description: 'Filter DSL. Operators: eq, ne, lt, lte, gt, gte, in, nin, and (array), or (array). Empty/omitted = no filter (still userId-scoped). Example: {updatedAt:{gt:"2026-01-01T00:00:00Z"}}.' },
        select: { type: 'array', items: { type: 'string' }, description: 'Fields to return. Unknown fields are dropped. Omit to return all allowed fields for the collection.' },
        limit: { type: 'number', description: 'Max docs (default 50, capped at 200).' },
        sort: { type: 'object', description: 'Mongo-style sort, e.g. {updatedAt:-1} or {deadline:1}. Use -1 for desc, 1 for asc.' }
      },
      required: ['collection']
    }
  },
  {
    type: 'function',
    name: 'tool_createTask',
    description: `Create a new task. author is required: say which skill, agent or session creates it. Optionally associate with a project, set status (${TASK_STATUS_LIST}), add notes, deadline, and urgency/importance flags.`,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string', description: 'Task title (required)' },
        author: { type: 'string', description: "Who creates the task (required, free text). Name the skill, scheduled agent or session doing it, e.g. 'skill /emails-filter', 'agent Tâches Pano (job-4fd657ec)', 'Claude Code cto-6b', 'Panorama chat'. 'UI Pano' is reserved for tasks created by hand in the app." },
        projectId: { type: 'string', description: 'Project ID to associate task with (optional)' },
        notes: { type: 'string', description: 'Task notes or description (optional)' },
        status: { type: 'string', enum: TASK_STATUSES, description: 'Task status (default: todo). Workflow: todo -> in_progress -> testing -> done' },
        deadline: { type: 'string', description: 'Deadline as ISO date string (optional)' },
        isUrgent: { type: 'boolean', description: 'Mark as urgent (optional)' },
        isImportant: { type: 'boolean', description: 'Mark as important (optional)' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Free-text tags/labels (optional)' },
        assigneeId: { type: 'string', description: 'User id of the person responsible for the task. Must be a member of the project (or the owner when no project). Different from ownership: the task always belongs to the caller, assigneeId marks who is responsible (optional)' },
        requestId: { type: 'string', description: 'Idempotency key (optional): a retry with the same requestId returns the task already created instead of a second one. A retry without it is also caught when title, author and project match a task created in the last 10 minutes (the answer then has deduplicated: true)' }
      },
      required: ['title', 'author']
    }
  },
  {
    type: 'function',
    name: 'tool_updateTask',
    description: 'Update a task. Supports partial updates - only pass the fields you want to change (title, notes, status, deadline, project, urgency/importance). Use "done" status to mark as completed. All fields are optional except taskId.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        taskId: { type: 'string', description: 'Task ID (required)' },
        title: { type: 'string', description: 'New task title (optional)' },
        notes: { type: 'string', description: 'New task notes - REPLACES the whole existing notes (optional)' },
        appendNotes: { type: 'string', description: 'Text appended after the existing notes, separated by a blank line. Use instead of notes to add a section without resending the existing content. Cannot be combined with notes (optional)' },
        status: { type: 'string', enum: TASK_STATUSES, description: 'New status - use "testing" while validating, "done" to mark as completed (optional)' },
        deadline: { type: 'string', description: 'New deadline as ISO date string (optional)' },
        projectId: { type: 'string', description: 'New project ID - use to move task to another project (optional)' },
        isUrgent: { type: 'boolean', description: 'Update urgency flag (optional)' },
        isImportant: { type: 'boolean', description: 'Update importance flag (optional)' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Replace the full tags/labels array. Pass [] to clear all tags (optional)' },
        assigneeId: { type: 'string', description: 'User id of the person responsible for the task. Must be a member of the project (or the owner when no project). Pass an empty string to clear the assignee (optional)' }
      },
      required: ['taskId']
    }
  },
  {
    type: 'function',
    name: 'tool_deleteTask',
    description: 'Delete a task by ID. The task moves to the trash: it disappears from every list immediately and is permanently removed after 7 days.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        taskId: { type: 'string', description: 'Task ID (required)' }
      },
      required: ['taskId']
    }
  },
  {
    type: 'function',
    name: 'tool_restoreTask',
    description: 'Restore a task from the trash (possible for 7 days after deletion, before the purge cron removes it).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        taskId: { type: 'string', description: 'Task ID (required)' }
      },
      required: ['taskId']
    }
  },
  {
    type: 'function',
    name: 'tool_tasksTrashed',
    description: 'List the tasks currently in the trash: deleted but not yet purged, most recently deleted first. Each entry carries deletedAt and daysLeft before the purge cron removes it for good. Use before tool_restoreTask to find the taskId of something deleted by mistake.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        limit: { type: 'number', description: 'Max tasks to return (default 50, capped at 200)' }
      },
      required: []
    }
  },
  {
    type: 'function',
    name: 'tool_createNote',
    description: 'Create a new note with title and optional content. Associate with a project if needed. Content can be markdown formatted.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string', description: 'Note title (required)' },
        content: { type: 'string', description: 'Note content - supports markdown (optional)' },
        projectId: { type: 'string', description: 'Project ID to associate note with (optional)' }
      },
      required: ['title']
    }
  },
  {
    type: 'function',
    name: 'tool_updateNote',
    description: 'Update a note by REPLACING whole fields (uses $set per field). WARNING: passing `content` OVERWRITES the entire note body, so anything you do not include is lost.\n\nMANDATORY: you MUST NOT call this with `content` unless you have just read the note with tool_noteById in the current conversation and are resending its full existing body verbatim plus your change. Never write `content` from memory, from an earlier/stale read, or from an assumption about what the note contains — always re-read immediately before overwriting, or you will silently destroy content you never saw.\n\nDO NOT use this to MODIFY a large note. Many notes hold thousands of lines and embedded base64 images (pasted screenshots); making the model re-emit that whole body verbatim is error-prone (a single dropped character corrupts the note or an image) and expensive in tokens. Both alternatives edit the body server-side, so the existing content never has to pass back through the model: to append or prepend a block, use tool_appendToNote; to change existing text in place, use tool_editNote (anchored find-replace).\n\nUse tool_updateNote for: renaming a note (title only), moving it to another project (projectId only), or a deliberate full-body replacement of a short note. "Partial" here is field-level only: you may set title alone without touching content, or vice-versa. All fields except noteId are optional; at least one must be provided.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        noteId: { type: 'string', description: 'Note ID (required)' },
        title: { type: 'string', description: 'New note title (optional)' },
        content: { type: 'string', description: 'New note body — supports markdown. REPLACES the entire existing body, NOT an append. Read current content via tool_noteById first and include it verbatim plus your changes. For adding a block to an existing note, prefer tool_appendToNote (optional)' },
        projectId: { type: 'string', description: 'New project ID (optional)' }
      },
      required: ['noteId']
    }
  },
  {
    type: 'function',
    name: 'tool_appendToNote',
    description: 'Add a block of text to an existing note WITHOUT resending its current body. The read-modify-write happens server-side: you send only the small `block`, and the existing content (however large — thousands of lines, embedded base64 images) never passes back through the model. This is the SAFE way to grow a note; prefer it over tool_updateNote whenever you are adding rather than fully rewriting.\n\nPlacement — three modes:\n• Default: append at the BOTTOM.\n• position:"top": prepend at the very start of the body.\n• afterMarker:"<text>": insert right after the line containing the first occurrence of <text>. Use this when the note has a fixed header the block must stay below — e.g. a note kept newest-first under an H1 title, where each meeting/day opens a new dated section BELOW the title but ABOVE the previous ones (pass the H1 as afterMarker). If afterMarker is given it wins over position; if the marker is not found the call errors (nothing is written) rather than guessing.\n\nIdempotency: pass `skipIfContains` with a marker unique to your block (e.g. a dated header "### 3 juillet") — if the note body already contains that string, nothing is written and the call returns skipped:true. This makes it safe to run the same prep repeatedly and to run it from several sessions.\n\nThe rest of the body is preserved verbatim (no reflow, no blank-line trimming); only your block plus one `separator` is inserted.\n\nThe response `position` field says where the block really went: "afterMarker", "top", "bottom", or "whole-body" (note was empty).\n\nConcurrency: the write respects the note lock. If the note has unsaved changes in a Panorama editor tab (including one held by the calling user), the call fails with NOTE_HAS_UNSAVED_EDITS and writes nothing, because the next Save from the editor would erase the block. Retry once the note is saved or closed.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        noteId: { type: 'string', description: 'Note ID (required)' },
        block: { type: 'string', description: 'The markdown text to insert (required). Keep it to the new content only — do NOT include the existing note body' },
        position: { type: 'string', enum: ['top', 'bottom'], description: 'Where to insert the block when afterMarker is not used: "bottom" (default) appends at the end, "top" prepends at the start (optional)' },
        afterMarker: { type: 'string', description: 'Insert the block immediately after the line containing the first occurrence of this string (e.g. the note H1 title), keeping it below that header. Overrides position. Errors if the string is absent from the body (optional)' },
        separator: { type: 'string', description: 'String inserted between the existing body and the block. Default "\\n\\n" (one blank line). Ignored when the note is currently empty (optional)' },
        skipIfContains: { type: 'string', description: 'Idempotency guard: if the existing note body already contains this exact substring, skip the write and return skipped:true. Use a unique marker from your block, e.g. its dated header (optional)' }
      },
      required: ['noteId', 'block']
    }
  },
  {
    type: 'function',
    name: 'tool_editNote',
    description: 'Edit a note in place by replacing ONE exact occurrence of `oldText` with `newText`, server-side — the find-replace counterpart of tool_appendToNote. You send only the fragment to change; the rest of the body (however large — thousands of lines, embedded base64 images) never passes back through the model. Prefer this over tool_updateNote for ANY in-place modification of an existing note: fixing a line, updating a status, rewriting a paragraph, or deleting a block (newText: "").\n\nMatching rules: `oldText` must occur EXACTLY ONCE in the note body.\n• 0 matches → error OLD_TEXT_NOT_FOUND, nothing is written. Re-read the note with tool_noteById and copy the anchor verbatim (whitespace included).\n• 2+ matches → error AMBIGUOUS_MATCH, nothing is written. Extend oldText with surrounding lines until unique.\nAnchor on human-readable text — NEVER on a fragment of a base64 image.\n\nIdempotency: if oldText is absent but newText is already present in the body, the call returns skipped:true instead of an error, so the same edit is safe to retry from several sessions.\n\nConcurrency: the write is compare-and-swap — it only applies if the body is unchanged since the server read it. On conflict with a parallel writer the server re-reads and retries automatically (up to 3 times). The note lock is respected: if the note has unsaved changes in a Panorama editor tab (including one held by the calling user), the call fails with NOTE_HAS_UNSAVED_EDITS and writes nothing.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        noteId: { type: 'string', description: 'Note ID (required)' },
        oldText: { type: 'string', description: 'Exact text to replace, copied verbatim from the note body (whitespace included). Must occur exactly once; extend it with surrounding lines if needed to make it unique (required)' },
        newText: { type: 'string', description: 'Replacement text. Pass "" to delete oldText (required)' }
      },
      required: ['noteId', 'oldText', 'newText']
    }
  },
  {
    type: 'function',
    name: 'tool_deleteNote',
    description: 'Delete a note by ID. Use when the user wants to remove/delete a note permanently.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        noteId: { type: 'string', description: 'Note ID (required)' }
      },
      required: ['noteId']
    }
  },
  {
    type: 'function',
    name: 'tool_createLink',
    description: 'Create a new web link/bookmark with a name and URL. Optionally associate with a project.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', description: 'Link name/title (required)' },
        url: { type: 'string', description: 'Link URL (required). Will automatically add https:// if no scheme is provided.' },
        projectId: { type: 'string', description: 'Project ID to associate link with (optional)' }
      },
      required: ['name', 'url']
    }
  },
  {
    type: 'function',
    name: 'tool_userLogsFilter',
    description: 'List user logs with optional filter on recent days. Use when the user asks about their journal entries, logs, or activity history.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        lastDays: {
          type: 'number',
          description: 'Get logs from the last N days (e.g., 7 for last week, 30 for last month). When specified, returns all logs from that period (up to 1000). Without this filter, returns the 50 most recent logs.'
        },
        limit: {
          type: 'number',
          description: 'Max number of logs to return (max: 1000). Overrides default behavior.'
        }
      }
    }
  },
  {
    type: 'function',
    name: 'tool_emailsUpdateCache',
    description: 'Update the local email cache by fetching new messages from Gmail inbox. Retrieves the N most recent inbox messages, adds new ones to cache, and syncs labels for existing cached messages. Use when the user asks to refresh/sync/update their emails or check for new messages.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        maxResults: {
          type: 'number',
          description: 'Maximum number of inbox emails to fetch from Gmail API (default: 20, max: 500). To sync all inbox messages, use a high value like 500.'
        }
      }
    }
  },
  {
    type: 'function',
    name: 'tool_emailsSearch',
    description: 'Search through cached emails using Gmail query syntax or semantic search. Use when the user wants to find emails by sender, subject, content, or date range.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: {
          type: 'string',
          description: 'Search query (Gmail syntax like "from:sender@example.com subject:invoice" or natural language for semantic search)'
        },
        limit: {
          type: 'number',
          description: 'Maximum number of results to return (default: 10, max: 50)'
        },
        useSemanticSearch: {
          type: 'boolean',
          description: 'Use semantic/vector search instead of exact text matching (default: false)'
        }
      },
      required: ['query']
    }
  },
  {
    type: 'function',
    name: 'tool_projectsOverview',
    description: 'Get a complete panorama/overview/dashboard of ALL projects at once with their health, urgency, and stats. Use when the user asks for: "panorama", "overview", "dashboard", "status of all projects", "what projects need attention", "project health", "urgent projects", or wants to see the big picture across all projects. Returns comprehensive metrics: tasks (total/open/done/overdue), notes, links, files, health scores, and activity. Single call replaces multiple tool_projectsList + tool_tasksByProject calls.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        periodDays: {
          type: 'number',
          description: 'Period in days for activity and heat analysis (default: 14, min: 1, max: 365)'
        }
      }
    }
  },
  {
    type: 'function',
    name: 'tool_focusGet',
    description: 'Get the user\'s focus: the (max 3) workstreams shown at the top of the Overview page, each with its computed next action (pinned task first, else the most urgent open task of its projects), open and overdue task counts, and last activity. Use when the user asks what they should work on, their priorities, their "chantiers", or what the Overview shows.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {}
    }
  },
  {
    type: 'function',
    name: 'tool_focusSet',
    description: 'Replace the user\'s focus workstreams (max 3) shown at the top of the Overview page. The whole list is replaced, so pass every item to keep. Read tool_focusGet first. Use when the user decides or changes their priorities / "3 chantiers".',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        items: {
          type: 'array',
          description: 'Ordered focus items (0 to 3). An empty array clears the focus.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              title: { type: 'string', description: 'Workstream title, in the user\'s words (required)' },
              projectIds: { type: 'array', items: { type: 'string' }, description: 'Projects whose open tasks feed this workstream (optional)' },
              taskIds: { type: 'array', items: { type: 'string' }, description: 'Tasks pinned as next actions, in order; they win over project tasks (optional)' }
            },
            required: ['title']
          }
        }
      },
      required: ['items']
    }
  },
  {
    type: 'function',
    name: 'tool_emailsRead',
    description: 'Read the full content of one or more emails by their ID. Use when the user wants to see the complete message body and details.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        emailIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Array of email IDs (MongoDB _id or Gmail message ID) to read'
        },
        includeThread: {
          type: 'boolean',
          description: 'Include all messages in the thread (default: false)'
        }
      },
      required: ['emailIds']
    }
  },
  {
    type: 'function',
    name: 'tool_emailsListLabels',
    description: 'List all Gmail labels available for the user. Use when the user wants to see available labels or when preparing to add/remove labels.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {}
    }
  },
  {
    type: 'function',
    name: 'tool_emailsAddLabel',
    description: 'Add a Gmail label to an email. Use when the user wants to categorize or tag an email.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        messageId: {
          type: 'string',
          description: 'Gmail message ID of the email to label'
        },
        labelId: {
          type: 'string',
          description: 'Gmail label ID to add (e.g., "STARRED", "IMPORTANT", or custom label IDs)'
        }
      },
      required: ['messageId', 'labelId']
    }
  },
  {
    type: 'function',
    name: 'tool_emailsRemoveLabel',
    description: 'Remove a Gmail label from an email. Use when the user wants to remove a category or tag from an email.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        messageId: {
          type: 'string',
          description: 'Gmail message ID of the email'
        },
        labelId: {
          type: 'string',
          description: 'Gmail label ID to remove (e.g., "STARRED", "IMPORTANT", or custom label IDs)'
        }
      },
      required: ['messageId', 'labelId']
    }
  },
  {
    type: 'function',
    name: 'tool_emailsCreateLabel',
    description: 'Create a new Gmail label. Use when the user wants to create a new category/tag for organizing emails. Returns the created label with its ID, or the existing label if it already exists.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        labelName: {
          type: 'string',
          description: 'Name of the label to create (e.g., "panorama", "Important Project", "Follow-up")'
        }
      },
      required: ['labelName']
    }
  },
  {
    type: 'function',
    name: 'tool_emailsCleanCache',
    description: 'Clean the local email cache by removing old or archived emails while preserving important ones. Use when the user wants to reduce cache size or clean up old emails. Safe operation that only affects local cache, not Gmail.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        keepInbox: {
          type: 'boolean',
          description: 'Keep emails with INBOX label (default: true)'
        },
        keepRecent: {
          type: 'boolean',
          description: 'Keep recent emails based on daysToKeep parameter (default: true)'
        },
        daysToKeep: {
          type: 'number',
          description: 'Number of days to keep if keepRecent is true (default: 30, min: 1, max: 365)'
        },
        keepStarred: {
          type: 'boolean',
          description: 'Keep emails with STARRED label (default: true)'
        },
        keepImportant: {
          type: 'boolean',
          description: 'Keep emails with IMPORTANT label (default: true)'
        },
        dryRun: {
          type: 'boolean',
          description: 'If true, only simulates cleanup and returns what would be deleted without actually deleting (default: false)'
        }
      }
    }
  },
  {
    type: 'function',
    name: 'tool_mcpServersSync',
    description: 'Sync MCP server configurations from Claude Desktop config. Reads claude_desktop_config.json and imports server configurations into Panorama. Use when the user wants to import their existing MCP servers from Claude Desktop.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {},
      required: []
    }
  },
  {
    type: 'function',
    name: 'tool_readFile',
    description: 'Read the contents of a file from the local filesystem. Supports text files (markdown, JSON, JavaScript, etc.). Use when the user wants to read or examine file contents.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        filePath: {
          type: 'string',
          description: 'Absolute file path to read (e.g., /Users/name/.claude/plans/filename.md). Path must be absolute, not relative.'
        },
        encoding: {
          type: 'string',
          enum: ['utf8', 'utf16le', 'latin1', 'ascii'],
          description: 'Text encoding for reading the file (default: utf8)'
        }
      },
      required: ['filePath']
    }
  },
  {
    type: 'function',
    name: 'tool_createRelease',
    description: 'Create a new release note (global announcement visible to all users). Use when publishing release notes for a new version.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        version: { type: 'string', description: 'Version string (e.g., "1.2.3")' },
        title: { type: 'string', description: 'Short title for the release' },
        content: { type: 'string', description: 'Release notes content in markdown format' }
      },
      required: ['version', 'title', 'content']
    }
  },
  {
    type: 'function',
    name: 'tool_searchQualityTest',
    description: 'Run the Search Quality Test: builds queries from real notes/tasks/projects/emails, runs them through semantic search, and measures whether each source document comes back (top-3/top-5/top-10 success rate, MRR, average rank/score) plus automatic recommendations. Use to check semantic search health, or to compare before/after a reindex. The run is stored and can be re-read later with tool_searchQualityRun.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        limit: { type: 'number', description: 'Top-K depth used for each search (default 10, max 50)' },
        maxDocsPerKind: { type: 'number', description: 'Documents sampled per kind (default 10 for notes/tasks/emails, 5 for projects; max 50). Lower it for a fast check.' },
        kinds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Restrict the test to these kinds: note, task, project, email (default: all four)'
        },
        waitMs: { type: 'number', description: 'How long to wait for completion before returning the runId to poll with tool_searchQualityRun (default 50000, max 240000)' }
      }
    }
  },
  {
    type: 'function',
    name: 'tool_searchQualityRun',
    description: 'Read one stored Search Quality Test run: metrics, failure patterns, recommendations, the documents that failed and the queries that missed them. Use to poll a run started by tool_searchQualityTest, or to read the result of a run launched from the Preferences > Search Quality screen.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        runId: { type: 'string', description: 'Run id (optional: defaults to the most recent run)' }
      }
    }
  },
  {
    type: 'function',
    name: 'tool_searchQualityRuns',
    description: 'List recent Search Quality Test runs with their headline metrics (success rates, MRR, issue counts, embedding model used). Use to compare quality over time or to find the run id of an earlier test.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        limit: { type: 'number', description: 'Max runs to return (default 10, max 100)' }
      }
    }
  },
  {
    type: 'function',
    name: 'tool_searchHealth',
    description: 'Qdrant health for the current search configuration: URL configured, collection name, vector size, point count, and whether the collection dimensions match the active embedding model. Use as the first check when semantic search misbehaves.',
    parameters: { type: 'object', additionalProperties: false, properties: {} }
  },
  {
    type: 'function',
    name: 'tool_searchDiagnoseIndexing',
    description: 'Cross-check the database against the Qdrant index for the current user: document counts per kind, sampled documents missing a vector, and prioritized recommendations. Use to find out WHY a quality test failed before fixing anything.',
    parameters: { type: 'object', additionalProperties: false, properties: {} }
  },
  {
    type: 'function',
    name: 'tool_searchAutoFix',
    description: 'Find documents missing from the Qdrant index and reindex only those. Defaults to a dry run that reports what is missing without writing. Use after tool_searchDiagnoseIndexing, when the problem is missing documents rather than a bad model.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        dryRun: { type: 'boolean', description: 'Report only, do not reindex (default true)' },
        sampleSize: { type: 'number', description: 'Documents checked per kind (default 100, max 1000, 0 = all)' }
      }
    }
  },
  {
    type: 'function',
    name: 'tool_searchReindex',
    description: 'Rebuild the Qdrant index for the current user, either fully or for one kind. Starts a background job and returns a jobId to poll with tool_searchIndexStatus. Use when the embedding model changed, when the collection is empty, or when a whole kind is missing. This deletes and rewrites the user\'s points for the targeted scope.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        kind: {
          type: 'string',
          description: 'Reindex only this kind: project, task, note, session, line, alarm, link, userlog, email. Omit to reindex everything.'
        },
        targetUserId: {
          type: 'string',
          description: 'Reindex another user\'s documents (admin only). Omit to reindex your own.'
        }
      }
    }
  },
  {
    type: 'function',
    name: 'tool_searchIndexStatus',
    description: 'Progress of a reindex job started by tool_searchReindex: processed/total documents, upserts, errors, done flag.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        jobId: { type: 'string', description: 'Job id returned by tool_searchReindex' }
      },
      required: ['jobId']
    }
  },
];
