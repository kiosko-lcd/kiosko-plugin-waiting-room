// A real MQTT broker (Aedes) for the end-to-end check: anonymous, as many on a clinic's own network are.
import { Aedes } from 'aedes';
import { createServer } from 'node:net';
const broker = await Aedes.createBroker();
broker.on('publish', (p, c) => { if (c) console.log('publish', p.topic, p.retain ? '(retained)' : '', String(p.payload).slice(0, 80)); });
broker.on('subscribe', (s, c) => console.log('subscribe', s.map((x) => x.topic).join(','), c?.id ?? ''));
createServer(broker.handle).listen(1883, () => console.log('listening'));
