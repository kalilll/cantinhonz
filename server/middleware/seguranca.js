// Middlewares de segurança sem dependências externas:
// - Cabeçalhos HTTP defensivos (X-Content-Type-Options, X-Frame-Options, etc.)
// - Rate limiting em memória por IP para proteger login, geocodificação e APIs públicas
// - Configuração de CORS restrita ao domínio público em produção

const crypto = require("crypto");

function headersSeguranca(req, res, next) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
}

function criarRateLimit({ janelaMs, maximo, mensagem = "Muitas tentativas. Aguarde um instante e tente novamente." }) {
  const registros = new Map();

  // Limpa entradas expiradas periodicamente para não acumular memória.
  const intervalo = setInterval(() => {
    const agora = Date.now();
    for (const [chave, info] of registros.entries()) {
      if (agora >= info.resetEm) registros.delete(chave);
    }
  }, Math.max(60_000, janelaMs));
  if (intervalo.unref) intervalo.unref();

  return (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || "desconhecido";
    const agora = Date.now();
    let info = registros.get(ip);

    if (!info || agora >= info.resetEm) {
      info = { contagem: 0, resetEm: agora + janelaMs };
      registros.set(ip, info);
    }

    info.contagem += 1;
    if (info.contagem > maximo) {
      const segundos = Math.max(1, Math.ceil((info.resetEm - agora) / 1000));
      res.setHeader("Retry-After", String(segundos));
      return res.status(429).json({ erro: mensagem });
    }

    next();
  };
}

function opcoesCors() {
  const origensPermitidas = new Set();

  if (process.env.PUBLIC_URL) {
    try {
      origensPermitidas.add(new URL(process.env.PUBLIC_URL).origin);
    } catch {
      // PUBLIC_URL inválida: ignora e valida só localhost abaixo.
    }
  }

  return {
    origin(origin, callback) {
      // Requisições sem Origin (mesmo domínio, webhooks server-to-server, curl)
      if (!origin) return callback(null, true);
      if (origensPermitidas.has(origin)) return callback(null, true);
      if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
        return callback(null, true);
      }
      // Se PUBLIC_URL não foi configurada, não bloqueia para evitar quebrar deploy inicial.
      if (origensPermitidas.size === 0) return callback(null, true);
      return callback(null, false);
    },
  };
}

// Comparação em tempo constante resistente a ataques de temporização (timing attack).
function compararSeguro(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

module.exports = {
  headersSeguranca,
  criarRateLimit,
  opcoesCors,
  compararSeguro,
};
