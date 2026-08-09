import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import * as express from 'express';
import { AppModule } from './app.module';
import { readBodyLimit } from './config/body-limit';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors({ origin: '*' });

  // Raised well above the express default so a proxied MCP call carrying
  // a document is relayed rather than rejected. See config/body-limit.ts.
  const limit = readBodyLimit(process.env.MAX_BODY_SIZE);
  app.use(express.json({ limit }));
  app.use(express.urlencoded({ limit, extended: true }));

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  const port = process.env.PORT ?? 3011;
  await app.listen(port);
  console.log(`mcp-blackbox API listening on port ${port} (max body ${limit})`);
}
bootstrap();
