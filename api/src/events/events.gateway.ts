import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Trace } from '../traces/trace.entity';
import { API_KEY_ENV, matchesApiKey, presentedKey } from '../auth/api-key';

/**
 * The feed carries whole traces — request and response bodies included —
 * so it needs the same key the management API does. An HTTP-only guard
 * would leave every recorded payload readable by anyone who can open a
 * socket.
 */
@Injectable()
@WebSocketGateway({ cors: { origin: '*' } })
export class EventsGateway implements OnGatewayConnection {
  private readonly logger = new Logger(EventsGateway.name);

  @WebSocketServer()
  server: Server;

  constructor(private readonly config: ConfigService) {}

  handleConnection(client: Socket) {
    const configured = this.config.get<string>(API_KEY_ENV) ?? '';
    if (!configured) return;

    const handshake = client.handshake;
    const presented = presentedKey({
      authorization: handshake.headers?.authorization,
      apiKeyHeader: typeof handshake.headers?.['x-api-key'] === 'string' ? handshake.headers['x-api-key'] : undefined,
      apiKeyQuery: typeof handshake.query?.apiKey === 'string' ? handshake.query.apiKey : undefined,
    });

    if (!matchesApiKey(presented, configured)) {
      this.logger.warn('Rejected an unauthenticated trace feed subscriber');
      client.disconnect(true);
    }
  }

  broadcastTrace(trace: Trace) {
    this.server?.emit('trace:new', trace);
  }
}
