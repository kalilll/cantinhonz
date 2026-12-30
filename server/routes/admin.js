const express = require("express");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { criarRateLimit, compararSeguro } = require("../middleware/seguranca");

const router = express.Router();

// Proteção contra força bruta: no máximo 10 tentativas a cada 15 minutos por IP.
const limitarLogin = criarRateLimit({
  janelaMs: 15 * 60 * 1000,
  maximo: 10,
  mensagem: "Muitas tentativas de login. Aguarde alguns minutos e tente novamente.",
});

if (process.env.ADMIN_PASSWORD && !process.env.ADMIN_PASSWORD_HASH && process.env.ADMIN_PASSWORD.length < 8) {
  console.warn(
    "[seguranca] ATENÇÃO: ADMIN_PASSWORD tem menos de 8 caracteres. " +
      "Defina uma senha forte (ou ADMIN_PASSWORD_HASH com bcrypt) no .env."
  );
}

// Login simples com usuário/senha definidos no .env (aceita ADMIN_PASSWORD_HASH
// em bcrypt ou ADMIN_PASSWORD com comparação em tempo constante).
router.post("/login", limitarLogin, (req, res) => {
  const adminUser = process.env.ADMIN_USER;
  const adminPasswordHash = process.env.ADMIN_PASSWORD_HASH;
  const adminPassword = process.env.ADMIN_PASSWORD;
  const jwtSecret = process.env.JWT_SECRET;

  if (!adminUser || (!adminPasswordHash && !adminPassword) || !jwtSecret) {
    console.error("[admin] Variáveis ADMIN_USER, ADMIN_PASSWORD(_HASH) ou JWT_SECRET ausentes.");
    return res.status(503).json({ erro: "Login administrativo não está configurado no servidor." });
  }

  const { usuario, senha } = req.body || {};
  if (typeof usuario !== "string" || typeof senha !== "string" || !usuario || !senha) {
    return res.status(400).json({ erro: "Informe usuário e senha." });
  }

  const usuarioValido = compararSeguro(usuario, adminUser);
  let senhaValida = false;
  if (adminPasswordHash) {
    try {
      senhaValida = bcrypt.compareSync(senha, adminPasswordHash);
    } catch {
      senhaValida = false;
    }
  } else {
    senhaValida = compararSeguro(senha, adminPassword);
  }

  if (!usuarioValido || !senhaValida) {
    return res.status(401).json({ erro: "Usuário ou senha inválidos." });
  }

  const token = jwt.sign({ usuario: adminUser }, jwtSecret, {
    algorithm: "HS256",
    expiresIn: "12h",
  });
  res.json({ token });
});

module.exports = router;
