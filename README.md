# Persistent Priority Queue

A compact Node.js module that stores priority-queue items in a JSON file. The
queue survives process restarts and supports retrieving either the smallest or
largest priority without changing application code or requiring any package.

## Features

- Persistent JSON storage with safe temporary-file write and rename
- `insert`, `extract_min`, `extract_max`, `peek`, `update`, `delete`, and `is_empty`
- Unique string IDs and finite numeric priorities (negative values supported)
- Deterministic equal-priority rule: the item inserted first is selected first
- Clear validation errors for invalid input, duplicate IDs, corrupt files, and
  attempts to update a missing item
- Built only with Node.js standard library modules

## Requirements

- Node.js 18 or newer

## Project structure

```text
persistent-priority-queue/
├── module.js                 # Default-exported PersistentPriorityQueue class
├── test.js                   # Built-in Node test suite
├── package.json
├── README.md
└── data/
    └── priority-queue.json   # Default persisted queue state
```

## Setup and test

There are no dependencies to install.

```bash
cd persistent-priority-queue
npm test
```

## Quick start

```js
const PersistentPriorityQueue = require('./module');

// Uses ./data/priority-queue.json by default.
const queue = new PersistentPriorityQueue();

queue.insert({ task: 'reply to customer' }, 1, 'support-1');
queue.insert('generate report', 5, 'report-1');

console.log(queue.peek());
// { id: 'support-1', value: { task: 'reply to customer' }, priority: 1 }

console.log(queue.extract_max());
// { id: 'report-1', value: 'generate report', priority: 5 }
```

For a separate queue file (especially useful in tests), pass a path:

```js
const queue = new PersistentPriorityQueue('./data/my-queue.json');
```

## API reference

### `insert(value, priority, id)`

Adds an item and persists it immediately. `id` must be a unique, non-empty
string. `priority` must be a finite number. Lower numbers are selected by
`extract_min`; higher numbers by `extract_max`.

Returns `{ id, value, priority }`.

### `extract_min()`

Removes, persists, and returns the item with the smallest priority. Returns
`null` when the queue is empty.

### `extract_max()`

Removes, persists, and returns the item with the largest priority. Returns
`null` when the queue is empty.

### `peek(type = 'min')`

Returns the selected item without removing it. `type` is either `'min'` or
`'max'`. Returns `null` when empty.

### `update(id, updates)`

Updates `value`, `priority`, or both, then persists the result.

```js
queue.update('support-1', { priority: 0 });
queue.update('support-1', { value: { task: 'reply now' }, priority: 0 });
```

An ID cannot be changed. Updating an unknown ID throws an error.

### `delete(id)`

Removes and returns the item with that ID. Throws an error if no such item
exists.

### `is_empty()`

Returns `true` only when there are no items.

## Persistence and data format

The default data file is `data/priority-queue.json`. On construction, the
module loads that file. A missing file simply starts an empty queue; its parent
directory and JSON file are created on the first mutation. Malformed JSON or a
wrong file shape produces a clear error instead of silently discarding data.

Each mutation writes the full next state to a temporary file in the same
directory, then renames it to the configured storage path. This prevents a
partially written main file from a normal interrupted write.

Values must be JSON-serializable because they are stored in JSON: `null`,
strings, booleans, finite numbers, arrays, and plain JSON objects are suitable.
Functions, `undefined`, circular objects, and `BigInt` are rejected. Returned
object/array values are defensive copies, so changing a returned value cannot
silently change the queue in memory.

Stored records contain an internal `sequence` number. It is not part of the
public API; it ensures that equal priorities are deterministic: first inserted,
first selected, for both min and max operations.

## Data structure and complexity

The in-memory representation is an unsorted array. It keeps the implementation
easy to audit while naturally supporting both minimum and maximum selection.
For a small disk-backed queue, serializing and writing the whole file is often
more significant than scanning the array.

| Operation | In-memory time | Persistent write |
| --- | --- | --- |
| `insert` | O(n) (duplicate ID validation, then append) | O(n) |
| `peek` | O(n) | none |
| `extract_min` / `extract_max` | O(n) | O(n) |
| `update` / `delete` | O(n) | O(n) |
| `is_empty` | O(1) | none |

Space complexity is O(n) in memory and on disk.

### Trade-off

A heap makes one-end extraction faster, but supporting both min and max cleanly
would require a more complicated dual-heap/index design. This assignment uses
an array to keep correctness, stable ordering, ID updates, and persistence
transparent. For very large queues or high write volume, use a database-backed
queue or a carefully indexed heap design instead.

## Edge-case behavior

- Empty `peek`, `extract_min`, and `extract_max` return `null`.
- Duplicate IDs throw an error.
- `NaN`, `Infinity`, `-Infinity`, and non-number priorities throw an error.
- Invalid `peek` type or invalid update fields throw an error.
- Equal priorities are handled in insertion order.
- Missing storage is safe; corrupt storage is reported clearly.

## Practical uses

- Operating system process scheduling
- Hospital emergency triage
- Job/task scheduling
- Network packet prioritization
- Customer support ticket prioritization
- Graph algorithms such as Dijkstra's algorithm
- Retry queues with urgency levels
- Report-generation queues
- Background work in a small local Node.js process
