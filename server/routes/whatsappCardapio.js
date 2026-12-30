const express = require("express");
const { criarRateLimit } = require("../middleware/seguranca");
const { jaEstaNaLista } = require("../whatsapp-bot/contatos");

const router = express.Router();

// Limita consultas para mitigar enumeração de números cadastrados.
const limitarVerificacao = criarRateLimit({
  janelaMs: 5 * 60 * 1000,
  maximo: 20,
  mensagem: "Muitas verificações em sequência. Aguarde um instante.",
});

// Público: diz se um número de telefone já está na lista de envio diário do
// cardápio pelo WhatsApp.
router.get("/verificar", limitarVerificacao, (req, res) => {
  const numero = String(req.query.numero || "");
  res.json({ inscrito: jaEstaNaLista(numero) });
});

module.exports = router;
