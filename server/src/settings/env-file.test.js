import assert from 'node:assert/strict'
import test from 'node:test'
import dotenv from 'dotenv'
import { isWritableValue, maskSecret, upsertEnvFile } from './env-file.js'

const BOM = String.fromCharCode(0xfeff)

// Leitor de `.env` usado como oráculo da escrita: o que o `upsertEnvFile` grava
// tem de voltar igual na releitura.
const KEY_PATTERN = /^[A-Z_][A-Z0-9_]*$/i

const parseEnvLine = (line) => {
  const trimmed = line
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/^export\s+/, '')
  if (!trimmed || trimmed.startsWith('#')) return null

  const separator = trimmed.indexOf('=')
  if (separator < 1) return null

  const key = trimmed.slice(0, separator).trim()
  const value = trimmed
    .slice(separator + 1)
    .trim()
    .replace(/^(['"])([\s\S]*)\1$/, '$2')

  return KEY_PATTERN.test(key) ? [key, value] : null
}

const parseEnvFile = (content) => {
  const entries = {}
  for (const line of content.split(/\r?\n/)) {
    const entry = parseEnvLine(line)
    if (entry) entries[entry[0]] = entry[1]
  }
  return entries
}

test('atualiza uma chave existente preservando comentários e ordem', () => {
  const original = [
    '# Token do GitHub',
    'GITHUB_TOKEN=antigo',
    '',
    '# Rede',
    'PORT=4173',
  ].join('\n')

  const updated = upsertEnvFile(original, { GITHUB_TOKEN: 'github_pat_novo' })

  assert.equal(updated, [
    '# Token do GitHub',
    'GITHUB_TOKEN=github_pat_novo',
    '',
    '# Rede',
    'PORT=4173',
  ].join('\n') + '\n')
})

test('acrescenta chaves ausentes no fim do arquivo', () => {
  const updated = upsertEnvFile('PORT=4173\n', { GITHUB_ORG: 'acme' })
  assert.equal(updated, 'PORT=4173\n\nGITHUB_ORG=acme\n')
})

test('cria o conteúdo do zero quando o arquivo está vazio', () => {
  const updated = upsertEnvFile('', { GITHUB_ORG: 'acme', PANEL_ACCESS_TOKEN: 'abc' })
  assert.equal(updated, 'GITHUB_ORG=acme\nPANEL_ACCESS_TOKEN=abc\n')
})

test('substitui a linha mesmo com export, espaços ou BOM', () => {
  const original = `${BOM}export  GITHUB_TOKEN = antigo\n`
  assert.equal(upsertEnvFile(original, { GITHUB_TOKEN: 'novo' }), 'GITHUB_TOKEN=novo\n')
})

test('não confunde chaves com prefixo em comum', () => {
  const original = 'GITHUB_ORG=acme\nGITHUB_ORGANIZATION=outro\n'
  const updated = upsertEnvFile(original, { GITHUB_ORG: 'nova' })
  assert.equal(updated, 'GITHUB_ORG=nova\nGITHUB_ORGANIZATION=outro\n')
})

test('só põe aspas no que seria reinterpretado, e o que foi escrito volta idêntico', () => {
  const updated = upsertEnvFile('', { A: 'github_pat_x-1', B: 'com espaço' })
  assert.match(updated, /^A=github_pat_x-1$/m)
  assert.match(updated, /^B='com espaço'$/m)
})

// O oráculo é o `dotenv`, o mesmo que lê o `.env` na subida do painel: uma senha
// com aspas ou barra voltava corrompida porque ele não desfaz `\\` nem `\"`.
test('senhas com aspas, barra, # e crase voltam idênticas pelo dotenv', () => {
  const senhas = [
    'aspas"e\\barra',
    "simples'e\"duplas",
    'tem # cerquilha e espaço',
    'crase`e"duplas',
    'C:\\pasta\\arquivo',
    '$VAR ${outra}',
  ]
  for (const senha of senhas) {
    const lido = dotenv.parse(upsertEnvFile('', { SENHA: senha }))
    assert.equal(lido.SENHA, senha, senha)
  }
})

test('um valor com os três tipos de aspas não cabe no .env e é recusado', () => {
  const impossivel = `a'b\`c"d`
  assert.equal(isWritableValue(impossivel), false)
  assert.throws(() => upsertEnvFile('', { SENHA: impossivel }), /três tipos de aspas/)
})

test('o ciclo escrever e reler preserva os valores', () => {
  const values = { GITHUB_TOKEN: 'github_pat_abc123', GITHUB_ORG: 'acme', DEFAULT_FTP_HOST: 'ftp.exemplo.com.br' }
  assert.deepEqual(parseEnvFile(upsertEnvFile('# início\n', values)), values)
})

test('a máscara mostra o suficiente para identificar sem revelar o segredo', () => {
  assert.equal(maskSecret('github_pat_11AAAAAA0abcdefgh'), 'github_pat_…efgh')
  assert.equal(maskSecret(''), '')
  assert.equal(maskSecret('curta'), '••••')
  assert.equal(maskSecret('github_pat_11AAAAAA0abcdefgh').includes('AAAAAA'), false)
})
