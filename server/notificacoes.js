// Envia avisos por Telegram quando um pedido é pago (para a cozinha começar a
// preparar) e quando ele sai para entrega (com os dados do cliente para o
// entregador). Usa a API HTTP do Telegram diretamente, sem depender de
// bibliotecas extras — só precisa de um bot token e o(s) chat_id(s) de destino.

const crypto = require("crypto");

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID_COZINHA = process.env.TELEGRAM_CHAT_ID_COZINHA;
const CHAT_ID_ENTREGA = process.env.TELEGRAM_CHAT_ID_ENTREGA || CHAT_ID_COZINHA;

function escapeHtml(texto) {
  return String(texto ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function truncarTelegram(texto, limite = 3900) {
  if (texto.length <= limite) return texto;
  return `${texto.slice(0, limite)}\n... (mensagem resumida)`;
}

function formatarPreco(valor) {
  return Number(valor || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

// Token secreto usado no setWebhook e validado no cabeçalho
// X-Telegram-Bot-Api-Secret-Token para impedir requisições forjadas.
function obterSecretWebhookTelegram() {
  if (process.env.TELEGRAM_WEBHOOK_SECRET) {
    return process.env.TELEGRAM_WEBHOOK_SECRET;
  }
  if (!TOKEN) return null;
  const chaveBase = process.env.JWT_SECRET || TOKEN;
  return crypto
    .createHmac("sha256", chaveBase)
    .update(`telegram-webhook:${TOKEN}`)
    .digest("base64url")
    .slice(0, 48);
}

function chatAutorizadoTelegram(chatId) {
  if (chatId === undefined || chatId === null) return false;
  const idStr = String(chatId);
  const autorizados = [CHAT_ID_COZINHA, CHAT_ID_ENTREGA].filter(Boolean).map(String);
  if (autorizados.length === 0) return false;
  return autorizados.includes(idStr);
}

function linhaPagamento(pedido) {
  if (pedido.formaPagamento !== "dinheiro") {
    return "💳 Pago online (Pix/Cartão)";
  }
  if (pedido.pagamentoDinheiro?.trocoPara) {
    return (
      `💵 Pagamento em DINHEIRO na entrega\n` +
      `   Cliente vai pagar com: ${formatarPreco(pedido.pagamentoDinheiro.trocoPara)}\n` +
      `   Troco a levar: ${formatarPreco(pedido.pagamentoDinheiro.troco)}`
    );
  }
  return "💵 Pagamento em DINHEIRO na entrega (sem troco, valor exato)";
}

async function chamarApiTelegram(metodo, corpo) {
  if (!TOKEN) {
    console.log(`[Telegram] ${metodo} não enviado (TELEGRAM_BOT_TOKEN não configurado).`);
    return null;
  }
  try {
    const resp = await fetch(`https://api.telegram.org/bot${TOKEN}/${metodo}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
    });
    const dados = await resp.json();
    if (!dados.ok) {
      console.error(`[Telegram] Erro em ${metodo}:`, dados.description);
      return null;
    }
    return dados.result;
  } catch (e) {
    console.error(`[Telegram] Falha ao chamar ${metodo}:`, e.message);
    return null;
  }
}

async function enviarMensagemTelegram(chatId, texto, botoes) {
  if (!chatId) return null;

  if (!TOKEN) {
    console.log("[Telegram] Notificação não enviada (TELEGRAM_BOT_TOKEN não configurado).");
    return null;
  }

  const resultado = await chamarApiTelegram("sendMessage", {
    chat_id: chatId,
    text: truncarTelegram(texto),
    parse_mode: "HTML",
    reply_markup: botoes ? { inline_keyboard: botoes } : undefined,
  });

  return resultado ? { chatId: resultado.chat.id, messageId: resultado.message_id } : null;
}

async function editarMensagemTelegram(referencia, texto, botoes) {
  if (!referencia?.chatId || !referencia?.messageId) return;
  await chamarApiTelegram("editMessageText", {
    chat_id: referencia.chatId,
    message_id: referencia.messageId,
    text: truncarTelegram(texto),
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: botoes || [] },
  });
}

async function responderCliqueBotao(callbackQueryId, texto) {
  await chamarApiTelegram("answerCallbackQuery", {
    callback_query_id: callbackQueryId,
    text: texto,
  });
}

async function configurarWebhookTelegram() {
  if (!TOKEN || !process.env.PUBLIC_URL) return;
  const base = process.env.PUBLIC_URL.replace(/\/+$/, "");
  const url = `${base}/api/telegram/webhook`;
  const secretToken = obterSecretWebhookTelegram();
  const payload = secretToken ? { url, secret_token: secretToken } : { url };
  const resultado = await chamarApiTelegram("setWebhook", payload);
  if (resultado !== null) {
    console.log(`[Telegram] Webhook configurado com secret_token: ${url}`);
  }
}

function linhaItem(item) {
  if (!item.ingredientes || item.ingredientes.length === 0) {
    return `• ${item.quantidade}× ${escapeHtml(item.nome)}`;
  }
  const cabecalho = `• ${item.quantidade}× ${escapeHtml(item.nomeBase || item.nome)}`;
  const linhasIngredientes = item.ingredientes.map((ing) => `   – ${escapeHtml(ing)}`).join("\n");
  return `${cabecalho}\n${linhasIngredientes}`;
}

function textoBase(pedido) {
  const itens = pedido.itens.map(linhaItem).join("\n");
  return (
    `${itens}\n\n` +
    (pedido.cliente.observacoes ? `📝 Obs: ${escapeHtml(pedido.cliente.observacoes)}\n\n` : "") +
    `💰 Total: ${formatarPreco(pedido.total)}\n` +
    `${linhaPagamento(pedido)}\n` +
    `👤 Cliente: ${escapeHtml(pedido.cliente.nome)} (${escapeHtml(pedido.cliente.telefone)})`
  );
}

function textoEntregador(pedido, cabecalho) {
  return (
    `${cabecalho}\n\n` +
    `👤 ${escapeHtml(pedido.cliente.nome)}\n` +
    `📞 ${escapeHtml(pedido.cliente.telefone)}\n` +
    `📍 ${escapeHtml(pedido.cliente.endereco)}\n` +
    (pedido.cliente.observacoes ? `📝 Obs: ${escapeHtml(pedido.cliente.observacoes)}\n` : "") +
    `💰 Total: ${formatarPreco(pedido.total)}\n` +
    `${linhaPagamento(pedido)}` +
    (pedido.frete ? `\n📏 Distância: ${pedido.frete.distanciaKm} km (taxa ${formatarPreco(pedido.frete.taxa)})` : "")
  );
}

async function notificarCozinha(pedido) {
  const texto = `🍱 <b>Novo pedido — #${escapeHtml(pedido.id.slice(0, 8))}</b>\n\n${textoBase(pedido)}`;
  const botoes = [[{ text: "🍳 Marcar como Em Preparo", callback_data: `preparo:${pedido.id}` }]];
  return enviarMensagemTelegram(CHAT_ID_COZINHA, texto, botoes);
}

async function notificarEntregador(pedido) {
  const texto = textoEntregador(
    pedido,
    `🛵 <b>Saiu para entrega — Pedido #${escapeHtml(pedido.id.slice(0, 8))}</b>`
  );

  const botoes = [];
  if (pedido.linkMapa) {
    botoes.push([{ text: "🗺️ Abrir no Google Maps", url: pedido.linkMapa }]);
  }
  botoes.push([{ text: "✅ Marcar como Entregue", callback_data: `entregue:${pedido.id}` }]);
  return enviarMensagemTelegram(CHAT_ID_ENTREGA, texto, botoes);
}

async function atualizarMensagemCozinha(pedido) {
  if (!pedido.telegram?.cozinha) return;
  const texto =
    `🍱 <b>Pedido #${escapeHtml(pedido.id.slice(0, 8))}</b> — ` +
    `<i>${escapeHtml(rotuloStatus(pedido.status))}</i>\n\n${textoBase(pedido)}`;

  let botoes = [];
  if (pedido.status === "pago") {
    botoes = [[{ text: "🍳 Marcar como Em Preparo", callback_data: `preparo:${pedido.id}` }]];
  } else if (pedido.status === "em_preparo") {
    botoes = [[{ text: "🛵 Marcar Saiu para Entrega", callback_data: `saiu:${pedido.id}` }]];
  }
  await editarMensagemTelegram(pedido.telegram.cozinha, texto, botoes);
}

// Mantém os dados de entrega (endereço, telefone, troco, mapa) visíveis ao atualizar status.
async function atualizarMensagemEntregador(pedido) {
  if (!pedido.telegram?.entrega) return;
  const texto = textoEntregador(
    pedido,
    `🛵 <b>Pedido #${escapeHtml(pedido.id.slice(0, 8))}</b> — <i>${escapeHtml(rotuloStatus(pedido.status))}</i>`
  );

  const botoes = [];
  if (pedido.linkMapa && pedido.status === "saiu_para_entrega") {
    botoes.push([{ text: "🗺️ Abrir no Google Maps", url: pedido.linkMapa }]);
  }
  if (pedido.status === "saiu_para_entrega") {
    botoes.push([{ text: "✅ Marcar como Entregue", callback_data: `entregue:${pedido.id}` }]);
  }
  await editarMensagemTelegram(pedido.telegram.entrega, texto, botoes);
}

function rotuloStatus(status) {
  const rotulos = {
    aguardando_pagamento: "Aguardando pagamento",
    pago: "Confirmado",
    em_preparo: "Em preparo",
    saiu_para_entrega: "Saiu para entrega",
    entregue: "✅ Entregue",
    pagamento_recusado: "Pagamento recusado",
  };
  return rotulos[status] || status;
}

module.exports = {
  notificarCozinha,
  notificarEntregador,
  atualizarMensagemCozinha,
  atualizarMensagemEntregador,
  responderCliqueBotao,
  configurarWebhookTelegram,
  obterSecretWebhookTelegram,
  chatAutorizadoTelegram,
  escapeHtml,
};
