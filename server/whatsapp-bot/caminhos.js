// Onde o bot guarda o que muda enquanto roda: sessão do WhatsApp, lista de
// contatos e data do último envio.
//
// Em desenvolvimento (DATA_DIR não definido) tudo fica dentro de
// server/whatsapp-bot, como antes. Em produção (Render), DATA_DIR aponta pro
// disco persistente — senão tudo isso seria apagado a cada deploy.
const fs = require('fs');
const path = require('path');

const emProducao = Boolean(process.env.DATA_DIR);
const BASE = emProducao ? path.join(path.resolve(process.env.DATA_DIR), 'whatsapp') : __dirname;

const AUTH_DIR = emProducao ? path.join(BASE, 'auth_info') : path.join(__dirname, 'auth_info');
const CONTATOS_PATH = emProducao ? path.join(BASE, 'contatos.json') : path.join(__dirname, 'data', 'contatos.json');
const ULTIMO_ENVIO_PATH = emProducao ? path.join(BASE, 'ultimo-envio.json') : path.join(__dirname, 'data', 'ultimo-envio.json');

// Na primeira execução com disco novo, copia a lista de contatos que vem no projeto.
function prepararPastas() {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(CONTATOS_PATH), { recursive: true });
  if (!fs.existsSync(CONTATOS_PATH)) {
    const padrao = path.join(__dirname, 'data', 'contatos.json');
    if (fs.existsSync(padrao)) {
      fs.copyFileSync(padrao, CONTATOS_PATH);
    } else {
      fs.writeFileSync(CONTATOS_PATH, '[]', 'utf-8');
    }
  }
}

module.exports = { AUTH_DIR, CONTATOS_PATH, ULTIMO_ENVIO_PATH, prepararPastas };
