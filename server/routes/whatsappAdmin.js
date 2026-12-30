const express = require("express");
const { exigirAdmin } = require("../middleware/auth");

const router = express.Router();

router.use(exigirAdmin);

function carregar(modulo) {
  try {
    return require(modulo);
  } catch (erro) {
    console.error(`[whatsapp-admin] Não foi possível carregar ${modulo}:`, erro.message);
    return null;
  }
}

function dataDaRequisicao(texto) {
  if (!texto) return new Date();
  if (typeof texto !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(texto)) return null;
  const [ano, mes, dia] = texto.split("-").map(Number);
  const data = new Date(ano, mes - 1, dia);
  if (data.getFullYear() !== ano || data.getMonth() !== mes - 1 || data.getDate() !== dia) {
    return null;
  }
  return data;
}

router.get("/preview", (req, res) => {
  const data = dataDaRequisicao(req.query.data);
  if (!data) return res.status(400).json({ erro: "Data inválida, use o formato AAAA-MM-DD." });

  const cardapio = carregar("../whatsapp-bot/cardapio");
  const gerador = carregar("../whatsapp-bot/gerarCardapio");
  if (!cardapio || !gerador) return res.status(500).json({ erro: "Gerador de imagem indisponível." });

  try {
    const dados = cardapio.dadosDoDia(data);
    res.type("png").set("Cache-Control", "no-store").send(gerador.gerarCardapioPng(dados));
  } catch (erro) {
    console.error("[whatsapp-admin] Erro ao gerar a prévia:", erro);
    res.status(500).json({ erro: "Não foi possível gerar a imagem." });
  }
});

router.get("/status", (req, res) => {
  const bot = carregar("../whatsapp-bot/bot");
  if (!bot) return res.json({ botAtivo: false });
  res.json(bot.obterStatusPainel());
});

router.post("/enviar", (req, res) => {
  const bot = carregar("../whatsapp-bot/bot");
  if (!bot) return res.status(500).json({ erro: "Bot do WhatsApp indisponível." });
  const resultado = bot.enviarPeloPainel();
  res.status(resultado.ok ? 200 : 400).json(resultado);
});

module.exports = router;
