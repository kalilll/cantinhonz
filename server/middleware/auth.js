const jwt = require("jsonwebtoken");

function exigirAdmin(req, res, next) {
  if (!process.env.JWT_SECRET) {
    console.error("[auth] JWT_SECRET não configurado no servidor.");
    return res.status(500).json({ erro: "Autenticação não configurada no servidor." });
  }

  const cabecalho = req.headers.authorization || "";
  const token = cabecalho.startsWith("Bearer ") ? cabecalho.slice(7).trim() : null;

  if (!token) {
    return res.status(401).json({ erro: "Faça login para continuar." });
  }

  try {
    const dados = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
    req.admin = dados;
    next();
  } catch {
    return res.status(401).json({ erro: "Sessão expirada, faça login novamente." });
  }
}

module.exports = { exigirAdmin };
