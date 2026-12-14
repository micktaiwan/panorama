import assert from 'assert';
import { TOOL_HANDLERS } from '/imports/api/tools/handlers';

describe('Tool handlers (TDD - nouvelle structure)', function () {
  it('tool_tasksFilter should return all tasks with empty args', async function () {
    const result = await TOOL_HANDLERS.tool_tasksFilter({}, {});
    const parsed = JSON.parse(result.output);
    assert.ok(parsed.total > 0, 'Should return at least one task');
    assert.ok(Array.isArray(parsed.tasks), 'Should return tasks array');
  });

  it('tool_tasksFilter should filter by important flag', async function () {
    const result = await TOOL_HANDLERS.tool_tasksFilter({ important: true }, {});
    const parsed = JSON.parse(result.output);
    assert.ok(parsed.tasks.every(t => t.isImportant === true), 'All tasks should be important');
  });

  it('tool_tasksFilter compact omits notes and limit caps rows but keeps the full total', async function () {
    const full = JSON.parse((await TOOL_HANDLERS.tool_tasksFilter({}, {})).output);
    const result = await TOOL_HANDLERS.tool_tasksFilter({ compact: true, limit: 2 }, {});
    const parsed = JSON.parse(result.output);
    assert.ok(parsed.tasks.length <= 2, 'limit should cap rows');
    assert.strictEqual(parsed.total, full.total, 'total should report the full match count');
    assert.ok(parsed.tasks.every(t => !('notes' in t)), 'compact should omit notes');
  });

  it('tool_projectsList should return projects', async function () {
    const result = await TOOL_HANDLERS.tool_projectsList({}, {});
    const parsed = JSON.parse(result.output);
    assert.ok(Array.isArray(parsed.projects), 'Should return projects array');
    assert.ok(parsed.total >= 0, 'Should have total count');
  });

  it('tool_projectByName should find projects by name (partial match)', async function () {
    // First get a project name
    const listResult = await TOOL_HANDLERS.tool_projectsList({}, {});
    const projects = JSON.parse(listResult.output).projects;
    if (projects.length === 0) return; // Skip if no projects

    const firstProject = projects[0];
    const result = await TOOL_HANDLERS.tool_projectByName({ name: firstProject.name }, {});
    const parsed = JSON.parse(result.output);
    assert.ok(Array.isArray(parsed.projects), 'Should return a projects array');
    assert.ok(parsed.projects.length > 0, 'Should find at least one project');
    assert.ok(parsed.total >= 1, 'Should have total count');
    // Verify at least one project matches the search term
    const matches = parsed.projects.some(p => p.name.toLowerCase().includes(firstProject.name.toLowerCase()));
    assert.ok(matches, 'Should contain at least one project matching the search term');
  });

  it('tool_createTask should create task', async function () {
    const title = `Test task from TDD ${Date.now()}`;
    const result = await TOOL_HANDLERS.tool_createTask(
      { title, status: 'todo', author: 'test suite' },
      {}
    );
    const parsed = JSON.parse(result.output);
    assert.ok(parsed.taskId, 'Should return taskId');
    assert.strictEqual(parsed.title, title, 'Should return task title');
    assert.strictEqual(parsed.author, 'test suite', 'Should return task author');
  });

  it('tool_createTask with the same requestId returns the task already created', async function () {
    const requestId = `req-${Date.now()}`;
    const args = { title: `Retried create ${Date.now()}`, author: 'test suite', requestId };
    const first = JSON.parse((await TOOL_HANDLERS.tool_createTask(args, {})).output);
    const again = JSON.parse((await TOOL_HANDLERS.tool_createTask({ ...args, title: `${args.title} renamed` }, {})).output);
    assert.strictEqual(again.taskId, first.taskId);
    assert.strictEqual(again.deduplicated, true);
    const { TasksCollection } = await import('/imports/api/tasks/collections');
    assert.strictEqual(await TasksCollection.find({ clientRequestId: requestId }).countAsync(), 1);
  });

  it('tool_createTask retried without requestId within 10 minutes is not doubled', async function () {
    const args = { title: `Agent retry ${Date.now()}`, author: 'test suite' };
    const first = JSON.parse((await TOOL_HANDLERS.tool_createTask(args, {})).output);
    const again = JSON.parse((await TOOL_HANDLERS.tool_createTask(args, {})).output);
    assert.strictEqual(again.taskId, first.taskId);
    assert.strictEqual(again.deduplicated, true);
    const other = JSON.parse((await TOOL_HANDLERS.tool_createTask({ ...args, author: 'another agent' }, {})).output);
    assert.notStrictEqual(other.taskId, first.taskId, 'another author is another task');
  });

  it('tool_createTask should refuse a task without author', async function () {
    const result = await TOOL_HANDLERS.tool_createTask({ title: `No author ${Date.now()}` }, {});
    assert.ok(/author is required/.test(result.output), 'Should reject a missing author');
  });

  it('tool_updateTask should update task', async function () {
    // Create task first
    const createResult = await TOOL_HANDLERS.tool_createTask(
      { title: `Task to update ${Date.now()}`, author: 'test suite' },
      {}
    );
    const { taskId } = JSON.parse(createResult.output);

    // Update it
    const updateResult = await TOOL_HANDLERS.tool_updateTask(
      { taskId, notes: 'Updated from TDD test' },
      {}
    );
    const parsed = JSON.parse(updateResult.output);
    assert.strictEqual(parsed.updated, true, 'Should confirm update');
    assert.strictEqual(parsed.taskId, taskId, 'Should return taskId');
  });

  it('tool_updateTask appendNotes should append without replacing existing notes', async function () {
    const createResult = await TOOL_HANDLERS.tool_createTask(
      { title: `Task to append ${Date.now()}`, notes: 'first section', author: 'test suite' },
      {}
    );
    const { taskId } = JSON.parse(createResult.output);

    await TOOL_HANDLERS.tool_updateTask({ taskId, appendNotes: 'second section' }, {});
    const { TasksCollection } = await import('/imports/api/tasks/collections');
    const task = await TasksCollection.findOneAsync({ _id: taskId });
    assert.strictEqual(task.notes, 'first section\n\nsecond section');

    const both = await TOOL_HANDLERS.tool_updateTask({ taskId, notes: 'x', appendNotes: 'y' }, {});
    assert.ok(/not both/.test(both.output), 'notes + appendNotes must be rejected');
  });

  it('tool_semanticSearch should search workspace', async function () {
    const result = await TOOL_HANDLERS.tool_semanticSearch(
      { query: 'project management', limit: 5 },
      {}
    );
    const parsed = JSON.parse(result.output);
    assert.ok(Array.isArray(parsed.results), 'Should return results array');
  });

  it('tool_listTools should list all tools', async function () {
    const result = await TOOL_HANDLERS.tool_listTools({}, {});
    const parsed = JSON.parse(result.output);
    assert.ok(Array.isArray(parsed.tools), 'Should return tools array');
    assert.ok(parsed.total > 15, 'Should have at least 15 tools');
    // Verify all tools start with tool_ prefix
    const allHavePrefix = parsed.tools.every(t => t.name.startsWith('tool_'));
    assert.ok(allHavePrefix, 'All tools should have tool_ prefix');
  });
});
