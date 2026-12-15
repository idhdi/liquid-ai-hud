import { createServer } from 'node:net';

export function readCheckPort(name) {
  const raw = process.env[name];
  if (raw === undefined) return 0;
  const port = Number(raw);
  if (!/^[0-9]+$/.test(raw) || port > 65535) {
    throw new Error(name + ' 必须是 0 到 65535 的整数（0 表示自动分配）');
  }
  return port;
}

export async function pickDaemonPort() {
  const configured = readCheckPort('HUD_CHECK_PORT');
  if (configured) return configured;

  const reservation = createServer();
  await new Promise((resolve, reject) => {
    reservation.once('error', reject);
    reservation.listen(0, '127.0.0.1', resolve);
  });
  const { port } = reservation.address();
  await new Promise((resolve, reject) => {
    reservation.close(error => error ? reject(error) : resolve());
  });
  return port;
}
