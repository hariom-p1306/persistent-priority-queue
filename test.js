'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, beforeEach, test } = require('node:test');

const PersistentPriorityQueue = require('./module');

const temporaryDirectory = fs.mkdtempSync(
  path.join(os.tmpdir(), 'persistent-priority-queue-'),
);
const storagePath = path.join(temporaryDirectory, 'queue.json');

beforeEach(() => {
  fs.rmSync(storagePath, { force: true });
});

after(() => {
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});

function makeQueue() {
  return new PersistentPriorityQueue(storagePath);
}

test('insert persists an item and keeps its public shape', () => {
  const queue = makeQueue();
  const inserted = queue.insert({ task: 'review PR' }, 3, 'task-1');

  assert.deepEqual(inserted, {
    id: 'task-1', value: { task: 'review PR' }, priority: 3,
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(storagePath, 'utf8')).items[0], {
    id: 'task-1', value: { task: 'review PR' }, priority: 3, sequence: 0,
  });
});

test('extract_min removes the lowest-priority item', () => {
  const queue = makeQueue();
  queue.insert('normal', 5, 'normal');
  queue.insert('urgent', 1, 'urgent');
  queue.insert('later', 9, 'later');

  assert.deepEqual(queue.extract_min(), { id: 'urgent', value: 'urgent', priority: 1 });
  assert.deepEqual(queue.peek(), { id: 'normal', value: 'normal', priority: 5 });
});

test('extract_max removes the highest-priority item', () => {
  const queue = makeQueue();
  queue.insert('low', -2, 'low');
  queue.insert('high', 12, 'high');
  queue.insert('middle', 3, 'middle');

  assert.deepEqual(queue.extract_max(), { id: 'high', value: 'high', priority: 12 });
  assert.deepEqual(queue.peek('max'), { id: 'middle', value: 'middle', priority: 3 });
});

test('peek returns min by default and does not remove it', () => {
  const queue = makeQueue();
  queue.insert('a', 2, 'a');
  queue.insert('b', 1, 'b');

  assert.deepEqual(queue.peek(), { id: 'b', value: 'b', priority: 1 });
  assert.equal(queue.is_empty(), false);
  assert.deepEqual(queue.extract_min(), { id: 'b', value: 'b', priority: 1 });
});

test('peek(max) returns the maximum-priority item without removal', () => {
  const queue = makeQueue();
  queue.insert('a', 2, 'a');
  queue.insert('b', 8, 'b');

  assert.deepEqual(queue.peek('max'), { id: 'b', value: 'b', priority: 8 });
  assert.deepEqual(queue.peek(), { id: 'a', value: 'a', priority: 2 });
});

test('update can change a value while retaining priority', () => {
  const queue = makeQueue();
  queue.insert({ status: 'draft' }, 4, 'doc');

  assert.deepEqual(queue.update('doc', { value: { status: 'ready' } }), {
    id: 'doc', value: { status: 'ready' }, priority: 4,
  });
});

test('update can change priority and changes extraction order', () => {
  const queue = makeQueue();
  queue.insert('first', 5, 'first');
  queue.insert('second', 10, 'second');
  queue.update('second', { priority: 1 });

  assert.deepEqual(queue.extract_min(), { id: 'second', value: 'second', priority: 1 });
});

test('delete removes a specific item and reports it', () => {
  const queue = makeQueue();
  queue.insert('keep', 2, 'keep');
  queue.insert('remove', 3, 'remove');

  assert.deepEqual(queue.delete('remove'), { id: 'remove', value: 'remove', priority: 3 });
  assert.deepEqual(queue.peek(), { id: 'keep', value: 'keep', priority: 2 });
});

test('is_empty tracks an empty and a non-empty queue', () => {
  const queue = makeQueue();
  assert.equal(queue.is_empty(), true);
  queue.insert('item', 0, 'item');
  assert.equal(queue.is_empty(), false);
  queue.extract_min();
  assert.equal(queue.is_empty(), true);
});

test('empty extractions and peeks return null', () => {
  const queue = makeQueue();
  assert.equal(queue.extract_min(), null);
  assert.equal(queue.extract_max(), null);
  assert.equal(queue.peek(), null);
  assert.equal(queue.peek('max'), null);
});

test('equal priorities use FIFO insertion order for both ends', () => {
  const minQueue = makeQueue();
  minQueue.insert('first', 4, 'a');
  minQueue.insert('second', 4, 'b');
  minQueue.insert('third', 4, 'c');
  assert.equal(minQueue.extract_min().id, 'a');
  assert.equal(minQueue.extract_min().id, 'b');

  const maxStoragePath = path.join(temporaryDirectory, 'max-queue.json');
  fs.rmSync(maxStoragePath, { force: true });
  const maxQueue = new PersistentPriorityQueue(maxStoragePath);
  maxQueue.insert('first', 4, 'a');
  maxQueue.insert('second', 4, 'b');
  assert.equal(maxQueue.extract_max().id, 'a');
});

test('state survives a new instance using the same storage file', () => {
  const firstInstance = makeQueue();
  firstInstance.insert('persisted', 7, 'saved');
  firstInstance.insert('more urgent', 2, 'urgent');

  const restartedInstance = makeQueue();
  assert.deepEqual(restartedInstance.peek(), {
    id: 'urgent', value: 'more urgent', priority: 2,
  });
  assert.deepEqual(restartedInstance.extract_max(), {
    id: 'saved', value: 'persisted', priority: 7,
  });
});

test('mixed operations remain consistent after restart', () => {
  const queue = makeQueue();
  queue.insert('a', 8, 'a');
  queue.insert('b', 3, 'b');
  queue.insert('c', 6, 'c');
  queue.update('a', { priority: 1 });
  queue.delete('c');
  queue.insert('d', 10, 'd');

  const restarted = makeQueue();
  assert.equal(restarted.extract_min().id, 'a');
  assert.equal(restarted.extract_max().id, 'd');
  assert.equal(restarted.extract_min().id, 'b');
  assert.equal(restarted.is_empty(), true);
});

test('duplicate ids, invalid priorities, and invalid updates are rejected', () => {
  const queue = makeQueue();
  queue.insert('item', 1, 'same');

  assert.throws(() => queue.insert('other', 2, 'same'), /already exists/);
  assert.throws(() => queue.insert('bad', Number.NaN, 'nan'), /finite number/);
  assert.throws(() => queue.insert('bad', Infinity, 'infinity'), /finite number/);
  assert.throws(() => queue.insert('bad', '1', 'string-priority'), /finite number/);
  assert.throws(() => queue.update('same', {}), /value and\/or priority/);
  assert.throws(() => queue.update('same', { id: 'new-id' }), /cannot be updated/);
  assert.throws(() => queue.update('same', { priority: -Infinity }), /finite number/);
  assert.throws(() => queue.update('missing', { value: 'x' }), /No item/);
});

test('missing storage starts empty and malformed storage fails clearly', () => {
  const missingPath = path.join(temporaryDirectory, 'nested', 'missing.json');
  fs.rmSync(path.dirname(missingPath), { recursive: true, force: true });
  assert.equal(new PersistentPriorityQueue(missingPath).is_empty(), true);

  fs.writeFileSync(storagePath, '{ not valid JSON', 'utf8');
  assert.throws(() => new PersistentPriorityQueue(storagePath), /Unable to read queue storage/);
});

test('values are defensively copied and must be JSON-serializable', () => {
  const queue = makeQueue();
  const input = { nested: { count: 1 } };
  queue.insert(input, 1, 'copy');
  input.nested.count = 99;
  const result = queue.peek();
  result.value.nested.count = 55;

  assert.deepEqual(queue.peek().value, { nested: { count: 1 } });
  assert.throws(() => queue.insert(() => {}, 1, 'function'), /JSON-serializable/);
});
