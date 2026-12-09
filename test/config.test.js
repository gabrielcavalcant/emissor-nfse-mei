import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { documentoValido, formatarCentavos, lerArquivoEnv, montarConfig, paraCentavos } from '../src/config.js';
import { conferirRevisao } from '../src/portal.js';
import { abrirRegistro, idDaNota } from '../src/registro.js';
import { envExemplo, HOJE } from './exemplo.js';

test('valor vira centavos sem confundir milhar com decimal', () => {
  const casos = { '1500,00': 150000, '1.500,00': 150000, '1.500': 150000, '1500.00': 150000, '1500': 150000, '0,5': 50, 'R$ 10,01': 1001 };
  for (const [texto, esperado] of Object.entries(casos)) assert.equal(paraCentavos(texto), esperado, texto);
  for (const ruim of ['', 'abc', '1,234.56', '-5', '1500,001']) assert.equal(paraCentavos(ruim), null, ruim);
  assert.equal(formatarCentavos(123456789), '1.234.567,89');
  assert.equal(formatarCentavos(5), '0,05');
});

test('CPF e CNPJ, inclusive o CNPJ com letras', () => {
  for (const ok of ['529.982.247-25', '11.222.333/0001-81', '12.ABC.345/01DE-35']) assert.ok(documentoValido(ok), ok);
  for (const ruim of ['111.111.111-11', '529.982.247-26', '11.222.333/0001-82', '123']) assert.ok(!documentoValido(ruim), ruim);
});

test('configuração completa', () => {
  const c = montarConfig(envExemplo, HOJE);
  assert.equal(c.ambiente, 'teste');
  assert.equal(c.nota.competencia, '09/12/2026');
  assert.equal(c.nota.centavos, 150000);
});

test('junta todos os erros do .env numa mensagem', () => {
  assert.throws(
    () => montarConfig({ ...envExemplo, SERVICO_VALOR: '0', COMPETENCIA: '10/12/2026', TOMADOR_DOCUMENTO: '123' }, HOJE),
    (e) => /SERVICO_VALOR/.test(e.message) && /futuro/.test(e.message) && /TOMADOR_DOCUMENTO/.test(e.message),
  );
  assert.throws(() => montarConfig({ ...envExemplo, COMPETENCIA: '31/02/2026' }, HOJE), /dd\/mm\/aaaa/);
});

test('senha com # sem aspas é recusada em vez de chegar cortada', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'nfse-'));
  const arquivo = join(pasta, '.env');
  try {
    writeFileSync(arquivo, 'LOGIN_SENHA=abc#123\n');
    assert.throws(() => lerArquivoEnv(arquivo), /aspas/);
    writeFileSync(arquivo, "LOGIN_SENHA='abc#123'\n");
    assert.equal(lerArquivoEnv(arquivo).LOGIN_SENHA, 'abc#123');
  } finally {
    rmSync(pasta, { recursive: true });
  }
});

test('revisão aponta o que não bate', () => {
  const c = montarConfig(envExemplo, HOJE);
  assert.deepEqual(conferirRevisao('11.222.333/0001-81 01.07.01 R$ 1.500,00', c), []);
  assert.deepEqual(conferirRevisao('11.222.333/0001-81 01.07.01 R$ 11.500,00', c), ['valor 1.500,00']);
});

test('registro guarda a nota entre execuções', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'nfse-'));
  try {
    const arquivo = join(pasta, 'registro.json');
    const c = montarConfig(envExemplo, HOJE);
    abrirRegistro(arquivo).salvar(idDaNota(c), { situacao: 'incerta' });
    assert.equal(abrirRegistro(arquivo).buscar(idDaNota(c)).situacao, 'incerta');
    assert.notEqual(idDaNota(c), idDaNota(montarConfig({ ...envExemplo, SERVICO_VALOR: '1501' }, HOJE)));
  } finally {
    rmSync(pasta, { recursive: true });
  }
});
