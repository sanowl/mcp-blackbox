#!/usr/bin/env node
import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import { USAGE, UsageError, parseArgs } from './args';
import { ExchangeLog } from './exchange-log';
import { Reporter } from './reporter';
import { record } from './recorder';

/**
 * Records a stdio MCP server by standing between it and its client.
 *
 * The recording proxy covers Streamable HTTP, which is one of MCP's two
 * transports and not the common one: most servers today are subprocesses a
 * client launches and speaks to over a pipe. There is nothing to point a proxy
 * URL at, so instead the client launches this, and this launches the server.
 *
 * Two rules follow from being in that position, and everything else is detail.
 * stdout carries the protocol, so nothing but relayed bytes may ever be written
 * there — every message this program has for a human goes to stderr. And the
 * recording must not be able to break the recording: reporting is
 * fire-and-forget, a blackbox that is down costs traces and nothing else.
 */
async function main(): Promise<number> {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof UsageError) {
      process.stderr.write(`${err.message}\n\n${USAGE}`);
      return 64; // EX_USAGE
    }
    throw err;
  }

  const warn = (message: string) => {
    if (!options.quiet) process.stderr.write(`[blackbox] ${message}\n`);
  };

  const child = spawn(options.command, options.commandArgs, {
    stdio: ['pipe', 'pipe', 'inherit'],
    env: process.env,
  });

  child.on('error', (err) => {
    process.stderr.write(`[blackbox] could not start ${options.command}: ${err.message}\n`);
  });

  const log = new ExchangeLog();
  const reporter = new Reporter({
    apiUrl: options.apiUrl,
    targetId: options.targetId,
    apiKey: options.apiKey,
    // A session id ties this run's calls together the way an Mcp-Session-Id
    // does over HTTP. A pipe has no such header, so the wrapper mints one.
    sessionId: options.sessionId ?? `stdio-${randomUUID()}`,
    warn,
  });

  record(
    { clientIn: process.stdin, serverIn: child.stdin!, serverOut: child.stdout!, clientOut: process.stdout },
    log,
    reporter,
  );

  warn(`recording ${options.command} into target ${options.targetId}`);

  // The client's own signals belong to the server: it is the one doing the
  // work, and it should shut down the way it would without a wrapper.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => child.kill(signal));
  }

  const code = await new Promise<number>((resolve) => {
    child.on('close', (exitCode, signal) => resolve(exitCode ?? (signal ? 128 : 0)));
  });

  // A request still open when the server exits is the most useful thing in the
  // store: it is the call the server died on.
  for (const exchange of log.drain(`Server exited (${code}) before answering`)) {
    reporter.report(exchange);
  }

  await reporter.flush();
  warn(reporter.summary());

  return code;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    process.stderr.write(`[blackbox] ${err?.stack ?? err}\n`);
    process.exit(1);
  },
);
