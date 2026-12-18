export class DomainError extends Error {
  /**
   * @param {string} title - EMD ERR card title (e.g., "Reversal Not Allowed")
   * @param {string} message - Human-readable failure detail
   * @param {string} slc - Hierarchical EMD slice label (e.g., "2.1")
   * @param {Record<string, unknown>} [details]
   */
  constructor(title, message, slc, details = {}) {
    super(message);
    this.name = "DomainError";
    this.title = title;
    this.slc = slc;
    this.details = details;
  }
}

/**
 * Append-only EventStore modeled directly on the EMD LBA swim lane ("Game").
 */
export class EventStore {
  /**
   * @param {{ serviceName: string, storageKey?: string, storage?: Storage | null }} opts
   */
  constructor({ serviceName, storageKey = "", storage = null }) {
    this.serviceName = serviceName;
    this.storageKey = storageKey;
    this.storage = storage;
    this._events = this._loadInitial();
    this._listeners = new Set();
    this.version = 0;
    this._snapshot = null;
    this._persistTimer = null;

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      const handleUnload = () => this.flush();
      window.addEventListener("pagehide", handleUnload);
      window.addEventListener("beforeunload", handleUnload);
    }
  }

  _loadInitial() {
    if (!this.storage || !this.storageKey) return [];
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  flush() {
    if (this._persistTimer != null) {
      clearTimeout(this._persistTimer);
      this._persistTimer = null;
    }
    if (!this.storage || !this.storageKey) return;
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(this._events));
    } catch (_) {}
  }

  _persist() {
    if (!this.storage || !this.storageKey) return;
    if (typeof window === "undefined") {
      this.flush();
      return;
    }
    if (this._persistTimer != null) {
      clearTimeout(this._persistTimer);
    }
    this._persistTimer = setTimeout(() => {
      this._persistTimer = null;
      this.flush();
    }, 150);
  }

  /**
   * Append an immutable EVT record to this service stream.
   * @param {string} type
   * @param {Record<string, unknown>} data
   * @param {{ slc?: string, command?: string, timestamp?: string }} [meta]
   */
  append(type, data, meta = {}) {
    const evt = {
      id: `${this.serviceName.toLowerCase()}-${this._events.length + 1}`,
      service: this.serviceName,
      type,
      slc: meta.slc || "",
      command: meta.command || "",
      data: { ...data },
      timestamp: meta.timestamp || new Date().toISOString(),
    };
    this._events.push(evt);
    this.version += 1;
    this._snapshot = null;
    this._persist();
    for (const fn of this._listeners) {
      fn(evt, this._events);
    }
    return evt;
  }

  getEvents() {
    if (!this._snapshot) {
      this._snapshot = this._events.slice();
    }
    return this._snapshot;
  }

  clear() {
    this._events = [];
    this.version += 1;
    this._snapshot = null;
    this.flush();
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }
}
