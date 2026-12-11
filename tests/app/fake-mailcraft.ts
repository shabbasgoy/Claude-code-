/**
 * A stand-in for MailCraft's control port, for tests that drive the real hub.
 *
 * It speaks the same one-line-of-JSON protocol on 127.0.0.1 and answers from a
 * made-up mailbox held in memory, so the hub can be watched reading mail,
 * opening an email and losing the connection without a real mail program, a
 * real mailbox or anything being sent anywhere.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import path from 'node:path';

export interface FakeMail {
  id: number;
  from: string;
  subject: string;
  read: boolean;
  received: string;
  /** The mail server could not confirm the sender, as MailCraft reports it. */
  failedCheck?: boolean;
}

export interface FakeCall {
  method: string;
  params: Record<string, unknown>;
  /** Whether the request carried the control key. */
  carriedKey: boolean;
}

const INBOX = 10;
const ACCOUNT = 1;

type Json = Record<string, unknown>;

export class FakeMailcraft {
  /** The key a real MailCraft would write to its settings folder. */
  readonly key = randomBytes(24).toString('hex');
  /** Every request received after the opening challenge, oldest first. */
  readonly calls: FakeCall[] = [];
  /** Every line a client sent, the opening challenge included, exactly as it arrived. */
  readonly received: string[] = [];
  /** How many times a client asked the port to prove itself. */
  challenges = 0;
  /** When false the port cannot prove it holds the key, like some other program sitting on it. */
  proves = true;
  /** When true the search has not finished, as MailCraft reports while it is still indexing. */
  stillSearching = false;
  /**
   * When true the owner has the "Flagged" filter on in MailCraft's window. As in the real program,
   * every list is then drawn through it, and none of the made-up mail is flagged.
   */
  flaggedOnly = false;
  /** The name of a dialog open over MailCraft's window, as `ui.inspect` reports it; null when none is. */
  openDialog: string | null = null;
  private server: Server | undefined;
  private readonly sockets = new Set<Socket>();
  private boundPort = 0;

  constructor(public mails: FakeMail[] = []) {}

  get port(): number {
    return this.boundPort;
  }

  /** Starts listening. With no port named, the computer picks a free one. */
  async start(port = 0): Promise<number> {
    const server = createServer((socket) => this.serve(socket));
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
    this.boundPort = (server.address() as AddressInfo).port;
    return this.boundPort;
  }

  /** Stops answering, as when MailCraft is quit. */
  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    for (const socket of this.sockets) socket.destroy();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /** Writes the key file where MailCraft would, inside `settingsDir`. */
  async writeKeyFile(settingsDir: string): Promise<string> {
    await mkdir(settingsDir, { recursive: true });
    const file = path.join(settingsDir, `control-key.local-${this.boundPort}`);
    await writeFile(file, `${this.key}\n`, { mode: 0o600 });
    return file;
  }

  async removeKeyFile(settingsDir: string): Promise<void> {
    await rm(path.join(settingsDir, `control-key.local-${this.boundPort}`), { force: true });
  }

  /** The requests received for one method. */
  callsTo(method: string): FakeCall[] {
    return this.calls.filter((call) => call.method === method);
  }

  get unread(): number {
    return this.mails.filter((mail) => !mail.read).length;
  }

  private serve(socket: Socket): void {
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => undefined);
    let buffer = '';
    socket.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      for (let nl = buffer.indexOf('\n'); nl >= 0; nl = buffer.indexOf('\n')) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        socket.write(`${JSON.stringify(this.answer(line))}\n`);
      }
    });
  }

  private answer(line: string): Json {
    this.received.push(line);
    let request: Json;
    try {
      request = JSON.parse(line) as Json;
    } catch {
      return { ok: false, error: 'not JSON' };
    }
    const id = request.id;
    const method = typeof request.method === 'string' ? request.method : '';
    const params = (typeof request.params === 'object' && request.params !== null ? request.params : {}) as Json;

    if (method === 'auth.challenge') {
      this.challenges += 1;
      const nonce = typeof params.nonce === 'string' ? params.nonce : '';
      const key = this.proves ? this.key : 'some-other-key';
      return { id, ok: true, result: { proof: createHmac('sha256', key).update(`mailcraft-control-v1 ${nonce}`).digest('hex') } };
    }

    this.calls.push({ method, params, carriedKey: 'key' in request });
    if (request.key !== this.key) return { id, ok: false, error: 'unauthorized' };
    try {
      return { id, ok: true, result: this.run(method, params) };
    } catch (error) {
      return { id, ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  private find(id: unknown): FakeMail {
    const mail = this.mails.find((candidate) => candidate.id === id);
    if (!mail) throw new Error(`no message ${String(id)}`);
    return mail;
  }

  private run(method: string, params: Json): unknown {
    switch (method) {
      case 'folder.list':
        return {
          accounts: [
            {
              id: ACCOUNT,
              folders: [
                { id: INBOX, kind: 'inbox', name: 'Inbox', unread: this.unread },
                { id: INBOX + 1, kind: 'sent', name: 'Sent', unread: 0 },
              ],
            },
          ],
        };
      case 'mail.list': {
        if (params.folder !== INBOX || params.account !== ACCOUNT) return { messages: [] };
        const query = typeof params.query === 'string' ? params.query : '';
        const unreadOnly = /(^|\s)is:unread(\s|$)/.test(query);
        // Like a real search, `from:` matches anywhere in the From line, display name included.
        const from = /(?:^|\s)from:(\S+)/.exec(query)?.[1]?.toLowerCase();
        const limit = typeof params.limit === 'number' ? params.limit : 200;
        const listed = this.flaggedOnly
          ? []
          : this.mails.filter((mail) => (!unreadOnly || !mail.read) && (!from || mail.from.toLowerCase().includes(from)));
        const messages = listed
          .slice(0, limit)
          .map(({ id, from: sender, subject, read, received }) => ({ id, from: sender, subject, read, received }));
        // Like the real program: how many there are in all, however few the limit let through.
        return { messages, total: listed.length, rows: listed.length, unsearched: this.stillSearching ? 1 : 0 };
      }
      case 'mail.get': {
        const mail = this.find(params.id);
        return {
          id: mail.id,
          from: mail.from,
          subject: mail.subject,
          read: mail.read,
          received: mail.received,
          warnings: mail.failedCheck ? [{ kind: 'failedCheck', text: 'The sender could not be confirmed' }] : [],
          // As for an IMAP mailbox, where the headers are in hand before the email is listed.
          authentication: { spf: 'pass', dkim: 'pass', dmarc: mail.failedCheck ? 'fail' : 'pass' },
        };
      }
      case 'mail.select':
        this.find(params.id);
        return {};
      case 'mail.markRead':
        for (const id of Array.isArray(params.ids) ? params.ids : []) this.find(id).read = true;
        return {};
      case 'ui.focus':
        return {};
      case 'ui.inspect':
        // A window on Mail with its reading pane showing and nothing being written.
        return { ui: { backstage: false }, view: { module: 'mail', readingPane: 'right' }, beingWritten: [], dialog: this.openDialog, agentQuestion: null };
      case 'ui.backstage':
        return { value: false, page: 'info' };
      case 'view.mail':
        return { module: 'mail' };
      default:
        throw new Error(`unknown method ${method}`);
    }
  }
}
