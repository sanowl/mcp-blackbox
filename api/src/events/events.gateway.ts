import { Injectable } from '@nestjs/common';
import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'socket.io';
import { Trace } from '../traces/trace.entity';

@Injectable()
@WebSocketGateway({ cors: { origin: '*' } })
export class EventsGateway {
  @WebSocketServer()
  server: Server;

  broadcastTrace(trace: Trace) {
    this.server?.emit('trace:new', trace);
  }
}
