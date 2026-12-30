// Ponto único que aplica uma mudança de status de pedido, seja ela feita pelo
// painel administrativo ou por um clique de botão no Telegram.

const db = require("./db");
const {
  notificarEntregador,
  atualizarMensagemCozinha,
  atualizarMensagemEntregador,
} = require("./notificacoes");

class ErroStatusPedido extends Error {}

const STATUS_VALIDOS = [
  "aguardando_pagamento",
  "pago",
  "em_preparo",
  "saiu_para_entrega",
  "entregue",
  "pagamento_recusado",
];

// Transições permitidas via botões do Telegram (impede avançar pedido não pago).
const TRANSICOES_TELEGRAM = {
  pago: ["em_preparo", "saiu_para_entrega"],
  em_preparo: ["saiu_para_entrega"],
  saiu_para_entrega: ["entregue"],
};

async function atualizarStatusPedido(pedidoId, novoStatus, { origem = "admin" } = {}) {
  if (!STATUS_VALIDOS.includes(novoStatus)) {
    throw new ErroStatusPedido("Status inválido.");
  }

  let statusAnterior = null;
  let erroValidacao = null;

  const pedido = db.atualizarPedido(pedidoId, (p) => {
    statusAnterior = p.status;

    if (origem === "telegram") {
      const permitidos = TRANSICOES_TELEGRAM[statusAnterior] || [];
      if (!permitidos.includes(novoStatus)) {
        erroValidacao =
          statusAnterior === novoStatus
            ? "Este pedido já está nesse status."
            : "Transição de status não permitida para este pedido.";
        return false;
      }
    }

    p.status = novoStatus;
    return true;
  });

  if (!pedido) {
    throw new ErroStatusPedido("Pedido não encontrado.");
  }
  if (erroValidacao) {
    throw new ErroStatusPedido(erroValidacao);
  }

  // Avisa o entregador só na primeira vez que o pedido vira "saiu para entrega".
  if (novoStatus === "saiu_para_entrega" && statusAnterior !== "saiu_para_entrega" && !pedido.telegram?.entrega) {
    const referencia = await notificarEntregador(pedido);
    if (referencia) {
      const atualizado = db.atualizarPedido(pedidoId, (p) => {
        p.telegram = { ...(p.telegram || {}), entrega: referencia };
      });
      if (atualizado) Object.assign(pedido, atualizado);
    }
  } else {
    await atualizarMensagemEntregador(pedido);
  }

  await atualizarMensagemCozinha(pedido);

  return pedido;
}

module.exports = { atualizarStatusPedido, ErroStatusPedido, STATUS_VALIDOS };
