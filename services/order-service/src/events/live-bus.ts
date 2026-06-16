// Block F — in-process pub/sub used to push order-status changes to WebSocket
// subscribers. Single-replica scope on purpose: scaling order-service horizontally
// would need Redis pub/sub or a STAN/NATS layer to fan messages across replicas,
// but the spine is identical (the WebSocket handler subscribes; the saga emits).
//
// We keep this dead simple — Node's EventEmitter, one named topic. Listeners
// add and remove themselves via the 'order:status' channel; the WebSocket
// handler filters by orderId.
import { EventEmitter } from 'node:events'

export interface OrderStatusEvent {
  orderId: number
  status: string
  at: string // ISO timestamp
}

class LiveBus extends EventEmitter {
  publishStatus(event: OrderStatusEvent) {
    this.emit('order:status', event)
  }

  onStatus(listener: (event: OrderStatusEvent) => void) {
    this.on('order:status', listener)
    return () => this.off('order:status', listener)
  }
}

// One process-wide singleton. The saga writers import it; the WebSocket server
// subscribes to it.
export const liveBus = new LiveBus()

// Allow many concurrent WebSocket connections without Node warning at 11.
liveBus.setMaxListeners(0)
