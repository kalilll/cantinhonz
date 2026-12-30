const express = require("express");
const db = require("../db");
const { exigirAdmin } = require("../middleware/auth");
const { criarRateLimit } = require("../middleware/seguranca");
const { calcularFretePorEndereco, montarQueryEndereco, ErroGeocodificacao } = require("../distancia");

const router = express.Router();

// Protege a cota/cobrança da Geocoding API do Google contra spam.
const limitarCalculoFrete = criarRateLimit({
  janelaMs: 5 * 60 * 1000,
  maximo: 30,
  mensagem: "Muitas consultas de endereço em sequência. Aguarde um instante e tente novamente.",
});

// Público: expõe dados públicos usados no preenchimento do endereço no checkout
// (chave do Google Maps restrita ao navegador e coordenadas do restaurante).
router.get("/", (req, res) => {
  const config = db.getConfigEntrega();
  res.json({
    modo: "distancia",
    googleMapsBrowserKey: process.env.GOOGLE_MAPS_BROWSER_KEY || null,
    coordenadasRestaurante: config.distancia?.coordenadasRestaurante || null,
  });
});

// Público: calcula a taxa de entrega por distância (km) a partir do endereço.
router.post("/calcular", limitarCalculoFrete, async (req, res) => {
  const config = db.getConfigEntrega();
  const configDistancia = config.distancia || {};

  const { rua, numero, bairro, cidade, uf } = req.body || {};
  if (typeof rua !== "string" || typeof numero !== "string" || rua.trim().length < 3 || !numero.trim()) {
    return res.status(400).json({ erro: "Endereço incompleto." });
  }

  try {
    const enderecoTexto = montarQueryEndereco({
      rua,
      numero,
      bairro,
      cidade,
      uf,
      cidadeReferencia: configDistancia.cidadeReferencia,
    });
    const resultado = await calcularFretePorEndereco(enderecoTexto, configDistancia);
    res.json(resultado);
  } catch (e) {
    if (e instanceof ErroGeocodificacao) {
      return res.status(400).json({ erro: e.message });
    }
    console.error("Erro ao calcular frete por distância:", e);
    res.status(500).json({ erro: "Não foi possível calcular a taxa de entrega agora." });
  }
});

// Admin: lê a configuração de entrega por distância.
router.get("/admin", exigirAdmin, (req, res) => {
  const config = db.getConfigEntrega();
  res.json({
    modo: "distancia",
    distancia: config.distancia || {},
  });
});

// Admin: salva a configuração de entrega por distância.
router.put("/admin", exigirAdmin, (req, res) => {
  const d = req.body?.distancia || {};
  const latBruto = d.coordenadasRestaurante?.lat;
  const lngBruto = d.coordenadasRestaurante?.lng;
  const precoBruto = d.precoPorKm;
  if (
    latBruto === "" ||
    latBruto === null ||
    latBruto === undefined ||
    lngBruto === "" ||
    lngBruto === null ||
    lngBruto === undefined ||
    precoBruto === "" ||
    precoBruto === null ||
    precoBruto === undefined
  ) {
    return res.status(400).json({ erro: "Informe latitude, longitude e preço por km válidos." });
  }

  const lat = Number(latBruto);
  const lng = Number(lngBruto);
  const taxaBase = Number(d.taxaBase ?? 0);
  const precoPorKm = Number(precoBruto);
  const fatorRota = Number(d.fatorRota ?? 1);
  const raioMaximoKm =
    d.raioMaximoKm === null || d.raioMaximoKm === undefined || d.raioMaximoKm === ""
      ? null
      : Number(d.raioMaximoKm);

  if (
    !Number.isFinite(lat) ||
    lat < -90 ||
    lat > 90 ||
    !Number.isFinite(lng) ||
    lng < -180 ||
    lng > 180 ||
    (lat === 0 && lng === 0) ||
    !Number.isFinite(taxaBase) ||
    taxaBase < 0 ||
    !Number.isFinite(precoPorKm) ||
    precoPorKm < 0 ||
    !Number.isFinite(fatorRota) ||
    fatorRota < 1 ||
    (raioMaximoKm !== null && (!Number.isFinite(raioMaximoKm) || raioMaximoKm <= 0))
  ) {
    return res.status(400).json({ erro: "Configuração de entrega inválida. Verifique coordenadas, taxas e raio." });
  }

  db.salvarConfigEntrega({
    modo: "distancia",
    distancia: {
      coordenadasRestaurante: { lat, lng },
      cidadeReferencia: typeof d.cidadeReferencia === "string" ? d.cidadeReferencia.trim() : "",
      taxaBase,
      precoPorKm,
      fatorRota,
      raioMaximoKm,
    },
  });
  res.json({ ok: true });
});

module.exports = router;
