// Pilote UCI pour le binaire Stockfish (installé par le Dockerfile).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const CANDIDATES = [process.env.STOCKFISH_PATH, '/usr/games/stockfish', '/usr/bin/stockfish', '/usr/local/bin/stockfish'].filter(Boolean);

export class Stockfish {
  constructor() {
    this.path = CANDIDATES.find((p) => existsSync(p)) || null;
    this.proc = null;
    this.listeners = new Set();
    this.queue = Promise.resolve();
  }

  available() { return !!this.path; }

  _waitFor(pred, timeoutMs) {
    return new Promise((resolve, reject) => {
      const lines = [];
      const timer = setTimeout(() => { this.listeners.delete(fn); reject(new Error('Stockfish : délai dépassé')); }, timeoutMs);
      const fn = (line) => {
        lines.push(line);
        if (pred(line)) { clearTimeout(timer); this.listeners.delete(fn); resolve(lines); }
      };
      this.listeners.add(fn);
    });
  }

  _send(cmd) { this.proc.stdin.write(cmd + '\n'); }

  async _start() {
    if (this.proc) return;
    if (!this.path) throw new Error('Stockfish introuvable');
    const proc = spawn(this.path, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    this.proc = proc;
    let buf = '';
    proc.stdout.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        for (const fn of [...this.listeners]) fn(line);
      }
    });
    const reset = () => { if (this.proc === proc) this.proc = null; };
    proc.on('exit', reset);
    proc.on('error', reset);
    const ok = this._waitFor((l) => l === 'uciok', 10000);
    this._send('uci');
    await ok;
    this._send(`setoption name Threads value ${process.env.STOCKFISH_THREADS || 2}`);
    this._send(`setoption name Hash value ${process.env.STOCKFISH_HASH || 128}`);
    const ready = this._waitFor((l) => l === 'readyok', 10000);
    this._send('isready');
    await ready;
  }

  // Analyse une partie (liste de coups UCI depuis la position initiale).
  analyse({ moves = [], movetime, depth, multipv = 1, skill = 20 }) {
    const job = this.queue.then(() => this._analyse({ moves, movetime, depth, multipv, skill }));
    this.queue = job.catch(() => {});
    return job;
  }

  async _analyse({ moves, movetime, depth, multipv, skill }) {
    await this._start();
    this._send(`setoption name MultiPV value ${multipv}`);
    this._send(`setoption name Skill Level value ${skill}`);
    const ready = this._waitFor((l) => l === 'readyok', 10000);
    this._send('isready');
    await ready;
    this._send('position startpos' + (moves.length ? ' moves ' + moves.join(' ') : ''));
    const done = this._waitFor((l) => l.startsWith('bestmove'), (movetime || 30000) + 15000);
    this._send(depth ? `go depth ${depth}${movetime ? ` movetime ${movetime}` : ''}` : `go movetime ${movetime || 2000}`);
    let lines;
    try { lines = await done; } catch (e) {
      try { this._send('stop'); } catch {}
      this.proc?.kill(); this.proc = null;
      throw e;
    }
    const lines2 = {};
    let reachedDepth = 0;
    for (const l of lines) {
      if (!l.startsWith('info') || !l.includes(' pv ')) continue;
      const k = +(l.match(/ multipv (\d+)/)?.[1] || 1);
      const d = +(l.match(/ depth (\d+)/)?.[1] || 0);
      const sc = l.match(/ score (cp|mate) (-?\d+)/);
      const pv = l.split(' pv ')[1].trim().split(/\s+/);
      if (sc) lines2[k] = { depth: d, cp: sc[1] === 'cp' ? +sc[2] : null, mate: sc[1] === 'mate' ? +sc[2] : null, pv };
      reachedDepth = Math.max(reachedDepth, d);
    }
    const best = lines[lines.length - 1].split(/\s+/)[1];
    const candidates = Object.keys(lines2).sort((a, b) => a - b).map((k) => ({ uci: lines2[k].pv[0], ...lines2[k] }));
    return { best, candidates, depth: reachedDepth };
  }
}

export const stockfish = new Stockfish();
