// Bot do cardápio diário no WhatsApp — roda dentro do mesmo processo do site
// (chamado a partir de server/index.js).
//
// Importante: iniciarBotWhatsapp() NUNCA derruba o processo (nada de
// process.exit aqui) — se a configuração do bot estiver incompleta ou algo
// falhar, ele só loga o erro e o site continua rodando normalmente.
const fs = require('fs');
const path = require('path');
const cron = require('node-cron');
const pino = require('pino');

let makeWASocket;
let useMultiFileAuthState;
let DisconnectReason;
let downloadMediaMessage;
let fetchLatestBaileysVersion;

async function carregarBaileys() {
  if (makeWASocket) return;
  const baileys = await import('@whiskeysockets/baileys');
  makeWASocket = baileys.default;
  ({ useMultiFileAuthState, DisconnectReason, downloadMediaMessage, fetchLatestBaileysVersion } = baileys);
}

const { getCardapioDoDia } = require('./cardapio');
const { AUTH_DIR, ULTIMO_ENVIO_PATH, prepararPastas } = require('./caminhos');
const { formatarDataLocal } = require('../disponibilidadeHoje');
const {
  listarContatosTexto,
  adicionarContato,
  removerContato,
  carregarContatos,
  normalizarNumeroWhatsapp,
  variacoesNumeroBR,
} = require('./contatos');

const OWNER_NUMBER = normalizarNumeroWhatsapp(process.env.OWNER_NUMBER || '');
const OWNER_VARIACOES = OWNER_NUMBER ? variacoesNumeroBR(OWNER_NUMBER) : new Set();
const PREVIEW_CRON = process.env.PREVIEW_CRON || '0 9 * * *';
const TIMEZONE = process.env.TIMEZONE || 'America/Fortaleza';
const delayMinRaw = parseInt(process.env.DELAY_MIN_SECONDS || '3', 10);
const delayMaxRaw = parseInt(process.env.DELAY_MAX_SECONDS || '8', 10);
const DELAY_MIN = Math.max(1, Number.isFinite(delayMinRaw) ? delayMinRaw : 3) * 1000;
const DELAY_MAX = Math.max(DELAY_MIN / 1000, Number.isFinite(delayMaxRaw) ? delayMaxRaw : 8) * 1000;

const ownerJid = OWNER_NUMBER ? `${OWNER_NUMBER}@s.whatsapp.net` : null;

let estadoDoDia = {
  data: null,
  imagem: null,
  legenda: null,
  confirmado: false,
};

let conectado = false;
const estadoEnvio = { enviando: false, enviados: 0, falhas: 0, total: 0 };

function lerUltimoEnvio() {
  try {
    return JSON.parse(fs.readFileSync(ULTIMO_ENVIO_PATH, 'utf-8')).data || null;
  } catch {
    return null;
  }
}

function gravarUltimoEnvio(data) {
  try {
    fs.mkdirSync(path.dirname(ULTIMO_ENVIO_PATH), { recursive: true });
    fs.writeFileSync(ULTIMO_ENVIO_PATH, JSON.stringify({ data }), 'utf-8');
  } catch (erro) {
    console.error('[whatsapp-bot] Não consegui gravar a data do último envio:', erro.message);
  }
}

function jaEnviadoHoje() {
  return lerUltimoEnvio() === formatarDataLocal(new Date());
}

function garantirEstadoDeHoje() {
  const hoje = formatarDataLocal(new Date());
  if (estadoDoDia.data !== hoje) {
    estadoDoDia = { data: hoje, imagem: null, legenda: null, confirmado: false };
  }
}

function iniciarNovoDia() {
  const hoje = formatarDataLocal(new Date());
  const cardapio = getCardapioDoDia();
  if (!cardapio) {
    estadoDoDia = { data: hoje, imagem: null, legenda: null, confirmado: false };
    return;
  }
  estadoDoDia = {
    data: hoje,
    imagem: cardapio.imagem,
    legenda: cardapio.legenda,
    confirmado: false,
  };
}

function esperarAleatorio() {
  const ms = Math.floor(Math.random() * (DELAY_MAX - DELAY_MIN + 1)) + DELAY_MIN;
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function verificarNumeroDono(sock) {
  try {
    const resultado = await sock.onWhatsApp(OWNER_NUMBER);
    if (!resultado || resultado.length === 0 || !resultado[0].exists) {
      console.error(
        `⚠️ ATENÇÃO: o número "${OWNER_NUMBER}" configurado em OWNER_NUMBER NÃO foi encontrado no WhatsApp.\n` +
          `Verifique se está no formato correto: código do país + DDD + número, só dígitos (ex: 5586999998888).\n` +
          `As mensagens não vão chegar até isso ser corrigido.`
      );
      return;
    }
    console.log(`[whatsapp-bot] Número do dono confirmado no WhatsApp: ${resultado[0].jid}`);
  } catch (erro) {
    console.error('[whatsapp-bot] Não consegui verificar o número do dono:', erro.message);
  }
}

function iniciarBotWhatsapp() {
  if (!OWNER_NUMBER) {
    console.log(
      '[whatsapp-bot] OWNER_NUMBER não configurado no .env — bot do cardápio via WhatsApp desativado ' +
        '(o site continua funcionando normalmente).'
    );
    return;
  }

  conectar().catch((erro) => {
    console.error('[whatsapp-bot] Falha ao iniciar o bot do WhatsApp (site continua no ar):', erro);
  });
}

let sockAtual = null;
let cronAgendado = false;
let tentativasReconexao = 0;

function agendarPrevia() {
  if (cronAgendado) return;
  cronAgendado = true;
  console.log(`[whatsapp-bot] Prévia agendada: "${PREVIEW_CRON}" no fuso ${TIMEZONE}`);

  cron.schedule(
    PREVIEW_CRON,
    () => {
      console.log(`[whatsapp-bot] [${new Date().toLocaleString('pt-BR')}] Disparando prévia agendada...`);
      iniciarNovoDia();
      if (!estadoDoDia.imagem) {
        console.log('[whatsapp-bot] Sem cardápio pra hoje (domingo) - nenhuma prévia enviada.');
        return;
      }
      if (!sockAtual) {
        console.error('[whatsapp-bot] WhatsApp desconectado na hora da prévia — não consegui enviar.');
        return;
      }
      enviarPreviaParaDono(sockAtual).catch((erro) => {
        console.error('[whatsapp-bot] Erro ao enviar a prévia pro dono:', erro);
      });
    },
    { timezone: TIMEZONE }
  );
}

function reconectarDepoisDeUmaPausa() {
  tentativasReconexao += 1;
  const espera = Math.min(60000, 3000 * 2 ** Math.min(tentativasReconexao - 1, 5));
  console.log(`[whatsapp-bot] Nova tentativa de conexão em ${Math.round(espera / 1000)}s (tentativa ${tentativasReconexao}).`);
  setTimeout(() => {
    conectar().catch((erro) => {
      console.error('[whatsapp-bot] Falha ao reconectar:', erro);
      reconectarDepoisDeUmaPausa();
    });
  }, espera);
}

function soDigitos(jid) {
  return String(jid || '').split('@')[0].split(':')[0];
}

function ehNumeroDoDono(jidOuNumero) {
  const limpo = normalizarNumeroWhatsapp(soDigitos(jidOuNumero));
  return Boolean(limpo && OWNER_VARIACOES.has(limpo));
}

async function mensagemEhDoDono(sock, msg) {
  const { remoteJid, remoteJidAlt } = msg.key;
  if (ehNumeroDoDono(remoteJid) || ehNumeroDoDono(remoteJidAlt)) return true;
  if (remoteJid && remoteJid.endsWith('@lid')) {
    try {
      const numero = await sock.signalRepository?.lidMapping?.getPNForLID(remoteJid);
      return ehNumeroDoDono(numero);
    } catch {
      return false;
    }
  }
  return false;
}

async function conectar() {
  await carregarBaileys();

  prepararPastas();
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

  let version;
  try {
    ({ version } = await fetchLatestBaileysVersion());
  } catch {
    version = undefined;
  }

  const sock = makeWASocket({
    auth: state,
    version,
    logger: pino({ level: 'silent' }),
  });
  sockAtual = sock;

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      console.log('[whatsapp-bot] Escaneie o QR code abaixo no WhatsApp do número que vai enviar as mensagens:');
      require('qrcode-terminal').generate(qr, { small: true });
    }
    if (connection === 'close') {
      if (sockAtual === sock) {
        sockAtual = null;
        conectado = false;
      }
      const motivo = lastDisconnect?.error?.output?.statusCode;
      const detalhe = lastDisconnect?.error?.message || '';
      console.log('[whatsapp-bot] Conexão encerrada.', motivo, detalhe);

      if (motivo === DisconnectReason.loggedOut) {
        console.log(
          '[whatsapp-bot] A sessão foi desconectada pelo celular. Apague o conteúdo da pasta ' +
            'server/whatsapp-bot/auth_info/ e reinicie para escanear o QR code de novo.'
        );
        return;
      }
      if (motivo === 405) {
        console.log(
          '[whatsapp-bot] Erro 405: o WhatsApp recusou a conexão — quase sempre é a biblioteca desatualizada. ' +
            'Rode: npm install @whiskeysockets/baileys@latest'
        );
      }
      reconectarDepoisDeUmaPausa();
    } else if (connection === 'open') {
      tentativasReconexao = 0;
      conectado = true;
      console.log('[whatsapp-bot] Conectado ao WhatsApp com sucesso.');
      verificarNumeroDono(sock);
    }
  });

  agendarPrevia();

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    // Ignora sincronização de histórico/append ao reconectar para não reexecutar comandos antigos.
    if (type && type !== 'notify') return;

    for (const msg of messages || []) {
      try {
        if (!msg?.message) continue;
        if (!(await mensagemEhDoDono(sock, msg))) continue;

        const ehContatoCompartilhado = !!(msg.message.contactMessage || msg.message.contactsArrayMessage);
        const texto =
          msg.message.conversation ||
          msg.message.extendedTextMessage?.text ||
          msg.message.imageMessage?.caption ||
          '';
        if (!ehContatoCompartilhado && !texto.trim().startsWith('/')) continue;

        await tratarMensagemDono(sock, msg);
      } catch (erro) {
        console.error('[whatsapp-bot] Erro ao tratar mensagem do dono (site continua no ar):', erro);
      }
    }
  });
}

async function enviarPreviaParaDono(sock) {
  console.log(`[whatsapp-bot] Preparando prévia para enviar a: ${ownerJid}`);

  let imagemBuffer;
  try {
    imagemBuffer = fs.readFileSync(estadoDoDia.imagem);
  } catch (erro) {
    console.error('[whatsapp-bot] Falha ao ler a imagem do dia:', erro.message);
    await sock.sendMessage(ownerJid, {
      text:
        `⚠️ Não encontrei a imagem do cardápio de hoje em:\n${estadoDoDia.imagem}\n\n` +
        `Verifique se o arquivo existe com esse nome exato na pasta images/, e depois reinicie o bot.`,
    });
    return;
  }

  const texto =
    `📋 Cardápio de hoje pronto para revisão.\n\n` +
    `Comandos disponíveis:\n` +
    `/c - ver e editar a lista de contatos\n` +
    `/s - confirmar e enviar para os clientes agora\n` +
    `/m - substituir a imagem de hoje (envie a foto nova com a legenda /m)\n\n` +
    `Dica: pra adicionar contato novo, é só compartilhar o(s) contato(s) direto do WhatsApp aqui nessa conversa (não precisa digitar o número).`;

  await sock.sendMessage(ownerJid, {
    image: imagemBuffer,
    caption: `${estadoDoDia.legenda}\n\n(prévia - ainda não foi enviado pros clientes)`,
  });
  console.log('[whatsapp-bot] Imagem da prévia enviada com sucesso.');
  await sock.sendMessage(ownerJid, { text: texto });
}

async function resolverNumeroNoWhatsapp(sock, numero) {
  try {
    const [resultado] = (await sock.onWhatsApp(numero)) || [];
    if (resultado && resultado.exists === false) return { existe: false, numero };
    if (resultado && resultado.exists && String(resultado.jid).endsWith('@s.whatsapp.net')) {
      return { existe: true, numero: soDigitos(resultado.jid) };
    }
  } catch (erro) {
    console.warn('[whatsapp-bot] Não consegui verificar o número no WhatsApp agora:', erro.message);
  }
  return { existe: null, numero };
}

const ehPropriedade = (linha, nome) => new RegExp(`^(?:[\\w-]+\\.)?${nome}[;:]`, 'i').test(linha);
const valorDaLinha = (linha) => linha.slice(linha.indexOf(':') + 1).trim();

function parseVCard(vcard) {
  const linhas = String(vcard || '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/);

  let nome = '';
  const linhaFN = linhas.find((l) => ehPropriedade(l, 'FN'));
  if (linhaFN) nome = valorDaLinha(linhaFN);
  if (!nome) {
    const linhaN = linhas.find((l) => ehPropriedade(l, 'N'));
    if (linhaN) {
      const [sobrenome = '', primeiro = ''] = valorDaLinha(linhaN).split(';');
      nome = `${primeiro} ${sobrenome}`.trim();
    }
  }

  const telefones = linhas
    .filter((l) => ehPropriedade(l, 'TEL'))
    .sort((a, b) => Number(/waid=\d+/i.test(b)) - Number(/waid=\d+/i.test(a)));

  let numero = '';
  for (const linha of telefones) {
    const waid = linha.match(/waid=(\d+)/i);
    numero = normalizarNumeroWhatsapp(waid ? waid[1] : valorDaLinha(linha));
    if (numero) break;
  }

  return { nome, numero };
}

function estruturaDoVCard(vcard) {
  return String(vcard || '')
    .split(/\r?\n/)
    .map((l) => l.split(':')[0].replace(/=[^;:]*/g, '=…'))
    .filter(Boolean)
    .join(' | ');
}

async function tratarContatosCompartilhados(sock, msg) {
  const vcards = [];
  if (msg.message.contactMessage?.vcard) {
    vcards.push(msg.message.contactMessage.vcard);
  }
  if (msg.message.contactsArrayMessage?.contacts) {
    for (const contato of msg.message.contactsArrayMessage.contacts) {
      if (contato.vcard) vcards.push(contato.vcard);
    }
  }

  if (vcards.length === 0) {
    await sock.sendMessage(ownerJid, {
      text: 'Não consegui ler esse contato. Tente compartilhar de novo, ou use /add 5586999998888 Nome.',
    });
    return;
  }

  let adicionados = 0;
  let duplicados = 0;
  let invalidos = 0;
  let foraDoWhatsapp = 0;

  for (const vcard of vcards) {
    const { nome, numero: numeroLido } = parseVCard(vcard);
    if (!numeroLido) {
      console.warn('[whatsapp-bot] Contato compartilhado sem número legível. Campos do vCard:', estruturaDoVCard(vcard));
      invalidos += 1;
      continue;
    }
    const { existe, numero } = await resolverNumeroNoWhatsapp(sock, numeroLido);
    if (existe === false) {
      foraDoWhatsapp += 1;
      continue;
    }
    const resultado = adicionarContato(numero, nome);
    if (resultado.ok) adicionados += 1;
    else duplicados += 1;
  }

  const partes = [];
  if (adicionados > 0) partes.push(`${adicionados} contato(s) adicionado(s)`);
  if (duplicados > 0) partes.push(`${duplicados} já estavam na lista`);
  if (invalidos > 0) partes.push(`${invalidos} sem número válido`);
  if (foraDoWhatsapp > 0) partes.push(`${foraDoWhatsapp} sem WhatsApp`);

  const dica =
    invalidos > 0
      ? '\n\nQuando o WhatsApp não manda o número junto com o contato, use /add 5586999998888 Nome.'
      : '';
  await sock.sendMessage(ownerJid, {
    text: `📇 ${partes.join(', ')}.\n\nUse /c pra ver a lista completa.${dica}`,
  });
}

async function tratarMensagemDono(sock, msg) {
  if (msg.message.contactMessage || msg.message.contactsArrayMessage) {
    await tratarContatosCompartilhados(sock, msg);
    return;
  }

  const texto =
    msg.message.conversation ||
    msg.message.extendedTextMessage?.text ||
    msg.message.imageMessage?.caption ||
    '';
  const comando = texto.trim().split(' ')[0].toLowerCase();

  if (comando === '/c') {
    const lista = listarContatosTexto();
    await sock.sendMessage(ownerJid, {
      text:
        `Lista de contatos atual:\n\n${lista}\n\n` +
        `Para adicionar: /add 5586999998888 Nome do cliente (ou compartilhe o contato direto do WhatsApp, um ou vários de uma vez)\n` +
        `Para remover: /remove 5586999998888`,
    });
    return;
  }

  if (comando === '/add') {
    const partes = texto.trim().split(' ');
    const numeroDigitado = partes[1];
    const nome = partes.slice(2).join(' ');
    if (!numeroDigitado) {
      await sock.sendMessage(ownerJid, { text: 'Uso: /add 5586999998888 Nome do cliente' });
      return;
    }
    const numeroNormalizado = normalizarNumeroWhatsapp(numeroDigitado);
    if (!numeroNormalizado) {
      await sock.sendMessage(ownerJid, { text: 'Número inválido. Informe código do país + DDD + número (ex: 5586999998888).' });
      return;
    }
    const { existe, numero } = await resolverNumeroNoWhatsapp(sock, numeroNormalizado);
    if (existe === false) {
      await sock.sendMessage(ownerJid, { text: 'Esse número não está no WhatsApp. Confira o DDD e os dígitos.' });
      return;
    }
    const resultado = adicionarContato(numero, nome);
    await sock.sendMessage(ownerJid, {
      text: resultado.ok
        ? `Contato adicionado. A lista agora tem ${resultado.contatos.length} contatos.`
        : resultado.motivo,
    });
    return;
  }

  if (comando === '/remove') {
    const partes = texto.trim().split(' ');
    const numero = partes[1];
    if (!numero) {
      await sock.sendMessage(ownerJid, { text: 'Uso: /remove 5586999998888' });
      return;
    }
    const resultado = removerContato(numero);
    await sock.sendMessage(ownerJid, {
      text: resultado.ok
        ? `Contato removido. A lista agora tem ${resultado.contatos.length} contatos.`
        : resultado.motivo,
    });
    return;
  }

  if (comando === '/m') {
    if (!msg.message.imageMessage) {
      await sock.sendMessage(ownerJid, {
        text: 'Pra trocar a imagem, envie a foto nova com a legenda /m junto.',
      });
      return;
    }
    garantirEstadoDeHoje();
    if (!estadoDoDia.legenda) {
      iniciarNovoDia();
    }
    const buffer = await downloadMediaMessage(msg, 'buffer', {});
    const novoCaminho = path.join(__dirname, 'images', 'override-hoje.jpg');
    fs.mkdirSync(path.dirname(novoCaminho), { recursive: true });
    fs.writeFileSync(novoCaminho, buffer);
    estadoDoDia.data = formatarDataLocal(new Date());
    estadoDoDia.imagem = novoCaminho;
    if (!estadoDoDia.legenda) {
      const link = process.env.PUBLIC_URL || '';
      estadoDoDia.legenda = link ? `Cardápio do dia\n\nPeça já: ${link}` : 'Cardápio do dia';
    }
    estadoDoDia.confirmado = false;
    await sock.sendMessage(ownerJid, {
      text: 'Imagem de hoje atualizada. Envie /s quando estiver tudo certo para disparar.',
    });
    return;
  }

  if (comando === '/s') {
    garantirEstadoDeHoje();
    if (estadoEnvio.enviando) {
      await sock.sendMessage(ownerJid, { text: 'Já existe um envio em andamento.' });
      return;
    }
    if (estadoDoDia.confirmado || jaEnviadoHoje()) {
      await sock.sendMessage(ownerJid, { text: 'Já foi enviado hoje.' });
      return;
    }
    if (!estadoDoDia.imagem) {
      iniciarNovoDia();
    }
    if (!estadoDoDia.imagem) {
      await sock.sendMessage(ownerJid, { text: 'Não há cardápio configurado pra hoje (domingo).' });
      return;
    }
    if (carregarContatos().length === 0) {
      await sock.sendMessage(ownerJid, { text: 'A lista de contatos está vazia. Adicione contatos antes de enviar.' });
      return;
    }
    estadoDoDia.confirmado = true;
    await sock.sendMessage(ownerJid, { text: 'Confirmado! Iniciando o envio para os clientes...' });
    await enviarParaClientes(sock);
    return;
  }

  await sock.sendMessage(ownerJid, {
    text: 'Comando não reconhecido. Use /c, /s ou /m.',
  });
}

async function enviarParaClientes(sock) {
  let imagemBuffer;
  try {
    if (!estadoDoDia.imagem) throw new Error('Nenhuma imagem preparada para hoje.');
    imagemBuffer = fs.readFileSync(estadoDoDia.imagem);
  } catch (erro) {
    estadoDoDia.confirmado = false;
    console.error('[whatsapp-bot] Falha ao ler a imagem do dia:', erro.message);
    await sock.sendMessage(ownerJid, {
      text: `⚠️ Não consegui ler a imagem do cardápio (${estadoDoDia.imagem}). Envio cancelado.`,
    });
    return;
  }

  const contatos = carregarContatos();
  Object.assign(estadoEnvio, { enviando: true, enviados: 0, falhas: 0, total: contatos.length });
  let marcouEnvioHoje = false;

  try {
    for (const contato of contatos) {
      try {
        const { existe, numero } = await resolverNumeroNoWhatsapp(sock, contato.numero);
        if (existe === false) {
          console.error(`[whatsapp-bot] ${contato.numero} não está no WhatsApp — pulado.`);
          estadoEnvio.falhas += 1;
          continue;
        }
        await sock.sendMessage(`${numero}@s.whatsapp.net`, {
          image: imagemBuffer,
          caption: estadoDoDia.legenda || '',
        });
        estadoEnvio.enviados += 1;
        if (!marcouEnvioHoje) {
          gravarUltimoEnvio(formatarDataLocal(new Date()));
          marcouEnvioHoje = true;
        }
      } catch (erro) {
        console.error(`[whatsapp-bot] Falha ao enviar para ${contato.numero}:`, erro.message);
        estadoEnvio.falhas += 1;
      }
      await esperarAleatorio();
    }
  } finally {
    estadoEnvio.enviando = false;
    // Se nenhuma mensagem foi entregue, libera nova tentativa.
    if (!marcouEnvioHoje) {
      estadoDoDia.confirmado = false;
    }
  }

  await sock.sendMessage(ownerJid, {
    text: `Envio concluído: ${estadoEnvio.enviados} enviados, ${estadoEnvio.falhas} falharam.`,
  });
}

function obterStatusPainel() {
  return {
    botAtivo: Boolean(OWNER_NUMBER),
    conectado,
    contatos: carregarContatos().length,
    enviadoHoje: jaEnviadoHoje(),
    envio: { ...estadoEnvio },
  };
}

function enviarPeloPainel() {
  if (!OWNER_NUMBER) return { ok: false, erro: 'O bot do WhatsApp não está configurado (OWNER_NUMBER).' };
  if (!conectado || !sockAtual) return { ok: false, erro: 'O WhatsApp não está conectado agora. Tente de novo em instantes.' };
  if (estadoEnvio.enviando) return { ok: false, erro: 'Já existe um envio em andamento.' };
  if (jaEnviadoHoje()) return { ok: false, erro: 'O cardápio de hoje já foi enviado.' };
  if (carregarContatos().length === 0) return { ok: false, erro: 'A lista de contatos está vazia.' };

  iniciarNovoDia();
  if (!estadoDoDia.imagem) return { ok: false, erro: 'Não há cardápio configurado pra hoje (domingo).' };

  estadoDoDia.confirmado = true;
  enviarParaClientes(sockAtual).catch((erro) => {
    console.error('[whatsapp-bot] Erro durante o envio pelo painel:', erro);
  });
  return { ok: true };
}

module.exports = { iniciarBotWhatsapp, obterStatusPainel, enviarPeloPainel, parseVCard };
