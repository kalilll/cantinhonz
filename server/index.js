require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");

const { headersSeguranca, opcoesCors } = require("./middleware/seguranca");
const produtosRouter = require("./routes/produtos");
const pedidosRouter = require("./routes/pedidos");
const adminRouter = require("./routes/admin");
const opcoesQuentinhaRouter = require("./routes/opcoesQuentinha");
const disponibilidadeRouter = require("./routes/disponibilidade");
const freteRouter = require("./routes/frete");
const telegramWebhookRouter = require("./routes/telegramWebhook");
const whatsappCardapioRouter = require("./routes/whatsappCardapio");
const whatsappAdminRouter = require("./routes/whatsappAdmin");
const { configurarWebhookTelegram } = require("./notificacoes");

// Carregado com cuidado: se a dependência do bot (@whiskeysockets/baileys)
// falhar ao carregar por qualquer motivo, o site não pode cair por causa
// disso — só o bot fica desativado.
let iniciarBotWhatsapp = () => {};
try {
  ({ iniciarBotWhatsapp } = require("./whatsapp-bot/bot"));
} catch (erro) {
  console.error("[whatsapp-bot] Não foi possível carregar o módulo do bot (site continua no ar):", erro.message);
}

const app = express();

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(headersSeguranca);
app.use(cors(opcoesCors()));
app.use(express.json({ limit: "256kb" }));

app.use("/api/produtos", produtosRouter);
app.use("/api/pedidos", pedidosRouter);
app.use("/api/admin", adminRouter);
app.use("/api/opcoes-quentinha", opcoesQuentinhaRouter);
app.use("/api/disponibilidade", disponibilidadeRouter);
app.use("/api/frete", freteRouter);
app.use("/api/telegram", telegramWebhookRouter);
app.use("/api/whatsapp-cardapio", whatsappCardapioRouter);
app.use("/api/whatsapp-admin", whatsappAdminRouter);

// Arquivos do site (cardápio, checkout, painel admin)
app.use(express.static(path.join(__dirname, "..", "public")));

// Tratamento global de erros (evita vazar stack traces e trata JSON malformado)
app.use((err, req, res, next) => {
  if (err && err.type === "entity.parse.failed") {
    return res.status(400).json({ erro: "Corpo da requisição JSON inválido." });
  }
  if (err && err.type === "entity.too.large") {
    return res.status(413).json({ erro: "Requisição muito grande." });
  }
  console.error("[express] Erro não tratado:", err);
  res.status(500).json({ erro: "Erro interno no servidor." });
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`🍱 Servidor rodando em http://localhost:${PORT}`);
    configurarWebhookTelegram();
    iniciarBotWhatsapp();
  });
}

module.exports = app;
