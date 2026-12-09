import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// Guarda o que já foi enviado, para rodar duas vezes não gerar nota repetida.
export function idDaNota(config) {
  const { nota, tomador, prestadorCnpj, ambiente } = config;
  return createHash('sha256')
    .update(JSON.stringify([ambiente, prestadorCnpj, tomador.documento, nota.competencia, nota.centavos, nota.codigo, nota.descricao]))
    .digest('hex')
    .slice(0, 16);
}

export function abrirRegistro(arquivo) {
  const dados = existsSync(arquivo) ? JSON.parse(readFileSync(arquivo, 'utf8')) : {};
  return {
    buscar: (id) => dados[id],
    salvar(id, campos) {
      dados[id] = { ...dados[id], ...campos, atualizadoEm: new Date().toISOString() };
      mkdirSync(dirname(arquivo), { recursive: true });
      writeFileSync(`${arquivo}.tmp`, JSON.stringify(dados, null, 2));
      renameSync(`${arquivo}.tmp`, arquivo);
    },
  };
}
