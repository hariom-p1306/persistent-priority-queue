'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_STORAGE_PATH = path.join(__dirname, 'data', 'priority-queue.json');
const STATE_VERSION = 1;

/**
 * A small, synchronous, JSON-backed priority queue.
 *
 * Items are kept in an unsorted array. This deliberately favors a simple,
 * explainable design: inserts are O(1), while selecting either end is O(n).
 * For a file-backed interview assignment, disk I/O usually dominates these
 * small in-memory scans and this avoids a harder-to-maintain dual-heap design.
 */
class PersistentPriorityQueue {
  constructor(storagePath = DEFAULT_STORAGE_PATH) {
    if (typeof storagePath === 'object' && storagePath !== null) {
      storagePath = storagePath.storagePath;
    }

    if (typeof storagePath !== 'string' || storagePath.trim() === '') {
      throw new TypeError('storagePath must be a non-empty string.');
    }

    this.storagePath = path.resolve(storagePath);
    this.state = this._loadState();
  }

  insert(value, priority, id) {
    this._validateId(id);
    this._validatePriority(priority);
    const storedValue = this._cloneJsonValue(value, 'value');

    if (this.state.items.some((item) => item.id === id)) {
      throw new Error(`An item with id "${id}" already exists.`);
    }

    const item = {
      id,
      value: storedValue,
      priority,
      sequence: this.state.nextSequence,
    };

    this._commit(() => {
      this.state.items.push(item);
      this.state.nextSequence += 1;
    });

    return this._publicItem(item);
  }

  extract_min() {
    return this._extractByType('min');
  }

  extract_max() {
    return this._extractByType('max');
  }

  peek(type = 'min') {
    const index = this._findIndex(type);
    return index === -1 ? null : this._publicItem(this.state.items[index]);
  }

  update(id, updates) {
    this._validateId(id);
    this._validateUpdates(updates);

    const index = this.state.items.findIndex((item) => item.id === id);
    if (index === -1) {
      throw new Error(`No item with id "${id}" exists.`);
    }

    const item = this.state.items[index];
    const nextValue = Object.prototype.hasOwnProperty.call(updates, 'value')
      ? this._cloneJsonValue(updates.value, 'updates.value')
      : item.value;
    const nextPriority = Object.prototype.hasOwnProperty.call(updates, 'priority')
      ? updates.priority
      : item.priority;

    this._validatePriority(nextPriority);

    this._commit(() => {
      item.value = nextValue;
      item.priority = nextPriority;
    });

    return this._publicItem(item);
  }

  delete(id) {
    this._validateId(id);
    const index = this.state.items.findIndex((item) => item.id === id);
    if (index === -1) {
      throw new Error(`No item with id "${id}" exists.`);
    }

    let removed;
    this._commit(() => {
      [removed] = this.state.items.splice(index, 1);
    });

    return this._publicItem(removed);
  }

  is_empty() {
    return this.state.items.length === 0;
  }

  _extractByType(type) {
    const index = this._findIndex(type);
    if (index === -1) {
      return null;
    }

    let removed;
    this._commit(() => {
      [removed] = this.state.items.splice(index, 1);
    });

    return this._publicItem(removed);
  }

  _findIndex(type) {
    this._validateType(type);
    if (this.state.items.length === 0) {
      return -1;
    }

    let selectedIndex = 0;
    for (let index = 1; index < this.state.items.length; index += 1) {
      const candidate = this.state.items[index];
      const selected = this.state.items[selectedIndex];

      const isBetter = type === 'min'
        ? candidate.priority < selected.priority ||
          (candidate.priority === selected.priority && candidate.sequence < selected.sequence)
        : candidate.priority > selected.priority ||
          (candidate.priority === selected.priority && candidate.sequence < selected.sequence);

      if (isBetter) {
        selectedIndex = index;
      }
    }

    return selectedIndex;
  }

  _loadState() {
    if (!fs.existsSync(this.storagePath)) {
      return { version: STATE_VERSION, nextSequence: 0, items: [] };
    }

    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(this.storagePath, 'utf8'));
    } catch (error) {
      throw new Error(`Unable to read queue storage at "${this.storagePath}": ${error.message}`);
    }

    this._validateState(parsed);
    return parsed;
  }

  _commit(change) {
    const previousState = this._cloneState(this.state);
    try {
      change();
      this._persistState();
    } catch (error) {
      this.state = previousState;
      throw error;
    }
  }

  _persistState() {
    const directory = path.dirname(this.storagePath);
    fs.mkdirSync(directory, { recursive: true });

    const temporaryPath = path.join(
      directory,
      `.${path.basename(this.storagePath)}.${process.pid}.${Date.now()}.tmp`,
    );

    try {
      fs.writeFileSync(temporaryPath, `${JSON.stringify(this.state, null, 2)}\n`, 'utf8');
      fs.renameSync(temporaryPath, this.storagePath);
    } catch (error) {
      if (fs.existsSync(temporaryPath)) {
        fs.rmSync(temporaryPath, { force: true });
      }
      throw new Error(`Unable to persist queue storage at "${this.storagePath}": ${error.message}`);
    }
  }

  _validateState(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new Error(`Invalid queue storage at "${this.storagePath}": root must be an object.`);
    }
    if (state.version !== STATE_VERSION || !Array.isArray(state.items) ||
      !Number.isSafeInteger(state.nextSequence) || state.nextSequence < 0) {
      throw new Error(`Invalid queue storage at "${this.storagePath}": unsupported state shape.`);
    }

    const ids = new Set();
    const sequences = new Set();
    let highestSequence = -1;
    for (const item of state.items) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error(`Invalid queue storage at "${this.storagePath}": item must be an object.`);
      }
      this._validateId(item.id);
      this._validatePriority(item.priority);
      this._cloneJsonValue(item.value, `stored value for "${item.id}"`);
      if (!Number.isSafeInteger(item.sequence) || item.sequence < 0) {
        throw new Error(`Invalid queue storage at "${this.storagePath}": item sequence must be a non-negative integer.`);
      }
      if (ids.has(item.id) || sequences.has(item.sequence)) {
        throw new Error(`Invalid queue storage at "${this.storagePath}": duplicate item id or sequence.`);
      }
      ids.add(item.id);
      sequences.add(item.sequence);
      highestSequence = Math.max(highestSequence, item.sequence);
    }

    if (state.nextSequence <= highestSequence) {
      throw new Error(`Invalid queue storage at "${this.storagePath}": nextSequence must exceed every item sequence.`);
    }
  }

  _validateId(id) {
    if (typeof id !== 'string' || id.trim() === '') {
      throw new TypeError('id must be a non-empty string.');
    }
  }

  _validatePriority(priority) {
    if (typeof priority !== 'number' || !Number.isFinite(priority)) {
      throw new TypeError('priority must be a finite number.');
    }
  }

  _validateType(type) {
    if (type !== 'min' && type !== 'max') {
      throw new TypeError('peek type must be "min" or "max".');
    }
  }

  _validateUpdates(updates) {
    if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
      throw new TypeError('updates must be an object containing value and/or priority.');
    }
    if (Object.prototype.hasOwnProperty.call(updates, 'id')) {
      throw new TypeError('Item id cannot be updated.');
    }

    const keys = Object.keys(updates);
    if (keys.length === 0 || keys.some((key) => key !== 'value' && key !== 'priority')) {
      throw new TypeError('updates may contain only value and/or priority.');
    }
  }

  _cloneJsonValue(value, label) {
    try {
      const serialized = JSON.stringify(value);
      if (serialized === undefined) {
        throw new TypeError('not JSON-serializable');
      }
      return JSON.parse(serialized);
    } catch (error) {
      throw new TypeError(`${label} must be JSON-serializable for file persistence.`);
    }
  }

  _cloneState(state) {
    return JSON.parse(JSON.stringify(state));
  }

  _publicItem(item) {
    return {
      id: item.id,
      value: this._cloneJsonValue(item.value, 'stored value'),
      priority: item.priority,
    };
  }
}

module.exports = PersistentPriorityQueue;
