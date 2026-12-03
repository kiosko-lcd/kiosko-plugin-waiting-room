/**
 * Publishes one call to an MQTT broker, as a queue system or Node-RED would.
 *
 *   node --conditions=source scripts/e2e/publish.ts <host> <port> <topic> '<json>'
 */
import { connect } from 'node:net';
import { MqttClient } from '../../src/mqtt.ts';

const [host = '127.0.0.1', port = '1883', topic = 'waiting-room/calls', json = '{}'] = process.argv.slice(2);
const c = new MqttClient(connect({ host, port: Number(port) }));
await c.connect({ clientId: `publisher-${process.pid}` });
c.publish(topic, json);
await new Promise((r) => setTimeout(r, 200));
c.end();
