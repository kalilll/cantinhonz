const express = require("express");
const db = require("../db");
const { exigirAdmin } = require("../middleware/auth");
const { calcularDisponibilidadeEm } = require("../disponibilidadeHoje");

const router = express.Router();

function numeroNaoNegativo(valor) {
  if (valor === undefined || valor === null || valor === "") return false;
  const num = Number(valor);
  return Number.isFinite(num) && num >= 0;
}

// Público: retorna só tamanhos/grupos/itens ativos E disponíveis hoje
router.get("/", (req, res) => {
  const config = db.getOpcoesQuentinha();
  const disponibilidadeSemanal = db.getDisponibilidadeSemanal();
  const substituicoes = db.getSubstituicoes();
  const disponibilidadeHoje = calcularDisponibilidadeEm(new Date(), disponibilidadeSemanal, substituicoes);

  const publico = {
    tamanhos: config.tamanhos.filter((t) => t.ativo !== false),
    grupos: config.grupos
      .filter((g) => g.ativo !== false)
      .map((g) => {
        const idsPermitidosHoje = disponibilidadeHoje?.[g.id];
        return {
          ...g,
          itens: g.itens.filter((i) => {
            if (i.ativo === false) return false;
            if (!idsPermitidosHoje) return true;
            return idsPermitidosHoje.includes(i.id);
          }),
        };
      }),
  };
  res.json(publico);
});

// Admin: retorna tudo, incluindo itens desativados
router.get("/admin", exigirAdmin, (req, res) => {
  res.json(db.getOpcoesQuentinha());
});

// Admin: substitui toda a configuração (tamanhos + grupos + itens)
router.put("/admin", exigirAdmin, (req, res) => {
  const { tamanhos, grupos } = req.body || {};

  if (!Array.isArray(tamanhos) || !Array.isArray(grupos)) {
    return res.status(400).json({ erro: "Configuração inválida." });
  }

  for (const t of tamanhos) {
    if (!t || typeof t.id !== "string" || !t.id.trim() || typeof t.nome !== "string" || !t.nome.trim() || !numeroNaoNegativo(t.preco)) {
      return res.status(400).json({ erro: "Todo tamanho precisa de nome e preço válido." });
    }
    t.preco = Number(Number(t.preco).toFixed(2));
  }

  for (const g of grupos) {
    if (!g || typeof g.id !== "string" || !g.id.trim() || typeof g.nome !== "string" || !g.nome.trim() || !["inclusa", "adicional"].includes(g.tipo)) {
      return res.status(400).json({ erro: "Todo grupo precisa de nome e tipo válido." });
    }
    if (g.limites && typeof g.limites === "object") {
      for (const [k, v] of Object.entries(g.limites)) {
        if (v !== null && v !== undefined && (!Number.isFinite(Number(v)) || Number(v) < 0)) {
          return res.status(400).json({ erro: `Limite inválido no grupo "${g.nome}".` });
        }
        if (v !== null && v !== undefined) g.limites[k] = Math.floor(Number(v));
      }
    }
    for (const i of g.itens || []) {
      if (!i || typeof i.id !== "string" || !i.id.trim() || typeof i.nome !== "string" || !i.nome.trim()) {
        return res.status(400).json({ erro: `Item inválido no grupo "${g.nome}".` });
      }
      const extra = i.precoExtra === undefined || i.precoExtra === null || i.precoExtra === "" ? 0 : Number(i.precoExtra);
      if (!Number.isFinite(extra) || extra < 0) {
        return res.status(400).json({ erro: `Preço extra inválido em "${i.nome}".` });
      }
      i.precoExtra = Number(extra.toFixed(2));
    }
  }

  db.salvarOpcoesQuentinha({ tamanhos, grupos });
  res.json({ ok: true });
});

module.exports = router;
