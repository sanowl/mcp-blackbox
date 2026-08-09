import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import * as express from 'express';
import { AppModule } from './app.module';
import { readBodyLimit } from './config/body-limit';

async function bootstrap() {
  // Nest's own parsers are declined so the two halves of this service can
  // read their bodies differently: the proxy path takes bytes, the
  // management API takes JSON.
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.enableCors({ origin: '*' });

  // Raised well above the express default so a proxied MCP call carrying
  // a document is relayed rather than rejected. See config/body-limit.ts.
  const limit = readBodyLimit(process.env.MAX_BODY_SIZE);

  // Bytes for anything under /t, whatever content type it claims: a
  // recorder that re-serialises a body forwards a request the client never
  // sent. See proxy/raw-body.ts. body-parser marks the request as read, so
  // the JSON parser below leaves proxied bodies alone.
  app.use('/t', express.raw({ type: '*/*', limit }));
  app.use(express.json({ limit }));
  app.use(express.urlencoded({ limit, extended: true }));

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  // A trace is written after the exchange it describes has finished, so a
  // process killed mid-relay loses exactly the record of the call that was in
  // flight — and a recorder losing calls during a deploy loses them at the
  // least convenient moment. Shutdown hooks let the server drain, the BullMQ
  // worker finish its job, and the pool close, before the process exits.
  app.enableShutdownHooks();

  const port = process.env.PORT ?? 3011;
  await app.listen(port);
  console.log(`mcp-blackbox API listening on port ${port} (max body ${limit})`);
}
bootstrap();
