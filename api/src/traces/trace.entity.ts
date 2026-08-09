import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export type TraceStatus = 'ok' | 'error';

@Entity('traces')
@Index(['targetId', 'timestamp'])
@Index(['targetId', 'rpcMethod', 'timestamp'])
@Index(['targetId', 'toolName', 'timestamp'])
@Index(['targetId', 'sessionId', 'timestamp'])
@Index(['targetId', 'fingerprintHash'])
export class Trace {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  targetId: string;

  @Column({ type: 'jsonb', nullable: true })
  requestBody: unknown;

  @Column({ type: 'jsonb', nullable: true })
  responseBody: unknown;

  @Column({ type: 'varchar' })
  status: TraceStatus;

  @Column({ nullable: true, type: 'int' })
  httpStatus: number | null;

  @Column({ type: 'int' })
  latencyMs: number;

  @Column({ nullable: true, type: 'text' })
  errorDetail: string | null;

  // Pinned traces are never auto-pruned by the retention sweep. Every
  // error trace is pinned the moment it's recorded.
  @Column({ default: false })
  pinned: boolean;

  // Facts decoded off the JSON-RPC envelope at record time. Stored as
  // columns rather than dug out of the jsonb on every query, because
  // these are what you actually filter by: which method, which tool,
  // which session, and whether the tool itself failed.
  @Column({ nullable: true, type: 'varchar' })
  rpcMethod: string | null;

  @Column({ nullable: true, type: 'varchar' })
  rpcId: string | null;

  @Column({ nullable: true, type: 'varchar' })
  toolName: string | null;

  @Column({ nullable: true, type: 'int' })
  errorCode: number | null;

  // A tools/call that returned isError inside an otherwise fine result.
  // Neither the HTTP status nor the error envelope shows this.
  @Column({ default: false })
  toolFailed: boolean;

  @Column({ default: false })
  isNotification: boolean;

  @Column({ type: 'int', default: 0 })
  batchSize: number;

  @Column({ nullable: true, type: 'varchar' })
  sessionId: string | null;

  // Which request this was, as addressed under the proxy. A target is a
  // path prefix now, so targetId alone no longer identifies an endpoint:
  // two calls to different paths under one target used to be
  // indistinguishable in the store. Null means the target itself.
  //
  // The query string is deliberately not kept. It is the one part of a
  // request that redaction never sees, and a token in a query parameter
  // would land in Postgres in the clear.
  @Column({ nullable: true, type: 'varchar' })
  requestPath: string | null;

  @Column({ type: 'varchar', default: 'POST' })
  requestMethod: string;

  // How the call reached blackbox. 'http' is the recording proxy; 'stdio' is
  // the wrapper around a stdio MCP server, where there is no HTTP status, no
  // path and no session header — and saying so is better than leaving those
  // columns to be read as if there were.
  @Column({ type: 'varchar', default: 'http' })
  transport: string;

  // A streamed response is a sequence of events, not one body. Each frame
  // keeps the event name, the id and the millisecond it arrived at, so a
  // trace can show that an eight second call spent seven of them waiting
  // for its first frame. Null for a plain JSON response.
  @Column({ type: 'jsonb', nullable: true })
  frames: unknown;

  // How many frames the stream actually carried, which is not always how
  // many are stored: MAX_FRAMES_PER_TRACE bounds the array, and this
  // column is how you know it was bounded.
  @Column({ type: 'int', default: 0 })
  frameCount: number;

  // Milliseconds to the first byte of the response body, as distinct from
  // latencyMs, which is time to the response headers. For a streamed
  // answer those are very different numbers.
  @Column({ nullable: true, type: 'int' })
  ttfbMs: number | null;

  // Set only on failures. Groups repeat instances of the same problem, so
  // a target failing the same way ten thousand times is one incident with
  // a count rather than ten thousand rows to scroll past.
  @Column({ nullable: true, type: 'varchar' })
  fingerprintHash: string | null;
  // Set when a body was too large to store and was replaced by a marker
  // holding its size and its opening bytes. A trace that says so is honest
  // about what it is missing; one that stored null would be
  // indistinguishable from a call that had no body.
  @Column({ default: false })
  truncated: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  timestamp: Date;
}
