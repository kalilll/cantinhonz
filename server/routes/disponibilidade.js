const express = require("express");
const db = require("../db");
const { exigirAdmin } = require("../middleware/auth");
const { DIAS_SEMANA, calcularDisponibilidadeEm } = require("../disponibilidadeHoje");

const router = express.Router();

// Todas as rotas aqui são de uso exclusivo do painel administrativo.
router.use(exigirAdmin);

function parseDataISORigorosa(texto) {
  if (typeof texto !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(texto)) return null;
  const [ano, mes, dia] = texto.split("-").map(Number);
  const data = new Date(ano, mes - 1, dia);
  if (data.getFullYear() !== ano || data.getMonth() !== mes - 1 || data.getDate() !== dia) {
    return null;
  }
  return data;
}

function sanitizarMapaDisponibilidade(corpo) {
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) return null;
  const limpo = {};
  for (const [grupoId, ids] of Object.entries(corpo)) {
    if (grupoId === "__proto__" || grupoId === "constructor" || grupoId === "prototype") continue;
    if (!Array.isArray(ids)) return null;
    limpo[grupoId] = ids.filter((id) => typeof id === "string" && id.trim().length > 0);
  }
  return limpo;
}

// Retorna o padrão semanal completo (os 7 dias) e todas as substituições pontuais salvas.
router.get("/", (req, res) => {
  res.json({
    semanal: db.getDisponibilidadeSemanal(),
    substituicoes: db.getSubstituicoes(),
  });
});

// Salva o padrão de um dia da semana específico.
router.put("/semanal/:dia", (req, res) => {
  const { dia } = req.params;
  if (!DIAS_SEMANA.includes(dia)) {
    return res.status(400).json({ erro: "Dia da semana inválido." });
  }

  const dados = sanitizarMapaDisponibilidade(req.body);
  if (!dados) {
    return res.status(400).json({ erro: "Formato de disponibilidade inválido." });
  }

  const semanal = db.getDisponibilidadeSemanal();
  semanal[dia] = dados;
  db.salvarDisponibilidadeSemanal(semanal);
  res.json({ ok: true });
});

// Retorna a disponibilidade efetiva de uma data específica.
router.get("/data/:data", (req, res) => {
  const { data } = req.params;
  const dataObj = parseDataISORigorosa(data);
  if (!dataObj) {
    return res.status(400).json({ erro: "Data inválida, use uma data real no formato AAAA-MM-DD." });
  }

  const semanal = db.getDisponibilidadeSemanal();
  const substituicoes = db.getSubstituicoes();

  res.json({
    disponibilidade: calcularDisponibilidadeEm(dataObj, semanal, substituicoes) || {},
    temSubstituicao: Boolean(substituicoes[data]),
  });
});

// Cria ou atualiza a substituição pontual de uma data específica.
router.put("/data/:data", (req, res) => {
  const { data } = req.params;
  if (!parseDataISORigorosa(data)) {
    return res.status(400).json({ erro: "Data inválida, use uma data real no formato AAAA-MM-DD." });
  }

  const dados = sanitizarMapaDisponibilidade(req.body);
  if (!dados) {
    return res.status(400).json({ erro: "Formato de substituição inválido." });
  }

  const substituicoes = db.getSubstituicoes();
  substituicoes[data] = dados;
  db.salvarSubstituicoes(substituicoes);
  res.json({ ok: true });
});

// Remove a substituição de uma data, voltando a valer o padrão semanal normal.
router.delete("/data/:data", (req, res) => {
  const { data } = req.params;
  if (!parseDataISORigorosa(data)) {
    return res.status(400).json({ erro: "Data inválida, use uma data real no formato AAAA-MM-DD." });
  }

  const substituicoes = db.getSubstituicoes();
  delete substituicoes[data];
  db.salvarSubstituicoes(substituicoes);
  res.json({ ok: true });
});

module.exports = router;
