const express = require("express");
const { atualizarStatusPedido, ErroStatusPedido } = require("../pedidosService");
const {
  responderCliqueBotao,
  obterSecretWebhookTelegram,
  chatAutorizadoTelegram,
} = require("../notificacoes");
const { compararSeguro } = require("../middleware/seguranca");

const router = express.Router();

// Mapeia o texto do botão (callback_data) pro status que ele representa.
const ACAO_PARA_STATUS = {
  preparo: "em_preparo",
  saiu: "saiu_para_entrega",
  entregue: "entregue",
};

// O Telegram chama esta rota sempre que alguém interage com o bot.
// Valida o token secreto (X-Telegram-Bot-Api-Secret-Token) e o chat autorizado
// para impedir manipulação externa de status de pedidos.
router.post("/webhook", async (req, res) => {
  const secretEsperado = obterSecretWebhookTelegram();
  const secretRecebido = req.headers["x-telegram-bot-api-secret-token"];

  if (!secretEsperado || typeof secretRecebido !== "string" || !compararSeguro(secretRecebido, secretEsperado)) {
    return res.sendStatus(401);
  }

  // Responde 200 rápido para o Telegram não ficar reenviando.
  res.sendStatus(200);

  try {
    const callback = req.body?.callback_query;
    if (!callback) return;

    const chatId = callback.message?.chat?.id;
    if (!chatAutorizadoTelegram(chatId)) {
      console.warn("[Telegram] Callback ignorado de chat não autorizado:", chatId);
      await responderCliqueBotao(callback.id, "Sem permissão para alterar pedidos.");
      return;
    }

    const [acao, pedidoId] = String(callback.data || "").split(":");
    const novoStatus = ACAO_PARA_STATUS[acao];

    if (!novoStatus || !pedidoId) {
      await responderCliqueBotao(callback.id, "Ação não reconhecida.");
      return;
    }

    try {
      await atualizarStatusPedido(pedidoId, novoStatus, { origem: "telegram" });
      await responderCliqueBotao(callback.id, "Status atualizado ✅");
    } catch (erro) {
      if (erro instanceof ErroStatusPedido) {
        await responderCliqueBotao(callback.id, erro.message);
      } else {
        throw erro;
      }
    }
  } catch (erro) {
    console.error("Erro no webhook do Telegram:", erro);
  }
});

module.exports = router;
