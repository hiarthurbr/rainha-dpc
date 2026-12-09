# Painel e API de gestão Rainha DPC (Next.js · Vercel)

Aplicação **Next.js 16** (App Router) que reúne o painel de administração, com a marca da Rainha das Sete e interface em **[HeroUI](https://heroui.com/) v3** (Tailwind CSS 4; os tokens de cor e raio ficam em `app/globals.css`), e a API que o app Android usa. Foi feita para rodar na **Vercel**: sem disco local, com Postgres para os dados e Vercel Blob para os APKs.

| Peça | Onde | Observação |
|---|---|---|
| Painel | `app/login`, `app/(admin)/*` | React (client components), português do Brasil. Fonte Inter, vermelho `#d40d17` sobre grafite `#0d181d` e logo do site rainhadassete.com.br. |
| API do painel | `app/api/*` | Cookie de sessão `HttpOnly` + token CSRF. |
| API dos aparelhos | `app/api/v1/*` | `enroll`, `checkin`, `apks/:sha256`. Autenticada pelo token do aparelho. |
| Banco | Postgres (Neon pela integração da Vercel) | O esquema é criado sozinho no primeiro acesso. |
| APKs | Vercel Blob (privado) ou URL https externa | O navegador envia direto ao Blob (as funções da Vercel limitam o corpo a 4,5 MB). |

## Publicar na Vercel

1. **Importe** o repositório na Vercel e, em *Root Directory*, escolha **`web`**. O framework (Next.js) é detectado sozinho.
2. Na aba **Storage** do projeto, crie um banco **Postgres (Neon)**: a variável `DATABASE_URL` (ou `POSTGRES_URL`) é preenchida automaticamente. Crie também um **Blob store**: preenche `BLOB_READ_WRITE_TOKEN`.
3. Gere o par de chaves que assina as políticas (na sua máquina, uma vez):

   ```bash
   cd web
   npm ci
   npm run gen-keys
   ```

   O comando imprime a chave **privada** (`POLICY_SIGNING_KEY`) e a chave **pública** (`DPC_POLICY_PUBLIC_KEY`).
4. Em *Settings → Environment Variables* do projeto, cadastre:

   | Variável | Obrigatória | Para quê |
   |---|---|---|
   | `POLICY_SIGNING_KEY` | sim | Chave privada ECDSA P-256 (PEM; vale colar com `\n` no lugar das quebras de linha). **Guarde um backup**: sem ela, o app não valida mais as políticas. |
   | `SETUP_TOKEN` | sim, no primeiro acesso | Segredo que autoriza criar o primeiro administrador. |
   | `DATABASE_URL` / `BLOB_READ_WRITE_TOKEN` | sim | Preenchidas pela integração do passo 2. |
   | `BLOB_ACCESS` | não | `private` (padrão) ou `public`: o tipo do Blob store. Se o store foi criado como público, defina `public`; do contrário o envio de APK falha com 400. |
   | `PUBLIC_URL` | não | Endereço público HTTPS do painel, gravado no QR. Se ficar vazio, usa o domínio de produção da Vercel. |
   | `DPC_APK_URL`, `DPC_APK_CHECKSUM` | não | Valores padrão da release do DPC (também editáveis na página *Enrollment*). |
   | `DPC_UPDATE_REPO` | não | Repositório GitHub (`dono/repo`) cujas releases trazem o APK do DPC; padrão `hiarthurbr/rainha-dpc`. Use `off` para desligar a atualização automática do app. Repositório público; para elevar o limite da API do GitHub, defina também `DPC_UPDATE_GITHUB_TOKEN` (token sem permissões). |
   | `SESSION_HOURS` | não | Validade da sessão do painel (1 a 72 h, padrão 8). |
   | `MAX_APK_BYTES` | não | Tamanho máximo de APK (padrão 300 MiB). |

5. Faça o **deploy** e abra o endereço do projeto. Sem administradores, a tela de login pede para **criar o primeiro**: informe usuário, senha (12 caracteres ou mais) e o `SETUP_TOKEN`. Depois disso a rota de criação se fecha; o `SETUP_TOKEN` pode ser removido. Alternativa por linha de comando:

   ```bash
   DATABASE_URL='postgres://…' ADMIN_PASSWORD='uma senha longa' npm run create-admin -- nome-do-usuario
   ```

6. No **GitHub**, em *Settings → Secrets and variables → Actions → Variables*, cadastre `DPC_POLICY_PUBLIC_KEY` (a chave pública do passo 3) e `DPC_SERVER_URL` (o endereço do painel na Vercel). Rode a CI de novo para gerar um APK que confia nesta chave e fala com este painel.
7. No painel, em **Enrollment → Release do DPC**, informe a URL https do APK e o checksum do certificado (a CI o imprime no resumo do job e nas notas da release). Se o repositório for público, a URL estável é `https://github.com/<dono>/<repo>/releases/latest/download/app-release.apk`; em repositório privado, hospede o APK em uma URL pública. Em seguida gere o QR.

> **Proteção de deployment da Vercel.** Os aparelhos chamam `/api/v1/*` sem navegador e sem login da Vercel. O endereço usado no QR (domínio de produção) precisa estar acessível publicamente; se a *Deployment Protection* (Vercel Authentication) estiver ativa para esse endereço, os aparelhos recebem uma página de login em vez da API.

## Catálogo de aplicativos

Em **Aplicativos**:

- **Enviar arquivo**: o navegador envia o `.apk` direto ao Vercel Blob (privado). O painel registra o arquivo, lê-o em streaming para calcular SHA-256 e tamanho e só então o coloca no catálogo.
- **URL externa**: informe uma URL https pública (por exemplo, a release de um repositório). O painel baixa o arquivo uma vez para calcular o SHA-256; o aparelho baixa direto de lá.

Em ambos os casos o aparelho **confere SHA-256 e tamanho** antes de instalar e só envia o token dele ao próprio painel: redirecionamentos para outros hosts seguem sem o token.

## Desenvolvimento local

```bash
cd web
cp .env.example .env.local      # preencha DATABASE_URL (um Postgres local serve), POLICY_SIGNING_KEY e SETUP_TOKEN
npm ci
npm run dev                     # http://localhost:3000
```

Sem `BLOB_READ_WRITE_TOKEN` o painel funciona, mas o catálogo só aceita APK por URL externa. Cookies de sessão só levam `Secure` quando a requisição chega por https (ou com `x-forwarded-proto: https`), então o painel funciona em `http://localhost`.

| Comando | O que faz |
|---|---|
| `npm run typecheck` | TypeScript estrito. |
| `npm test` | Testes da API (Postgres em memória, PGlite) e **contrato com o app Android**. |
| `npm run build` | Build de produção do Next. |
| `npm run gen-keys` | Gera o par de chaves de assinatura das políticas. |
| `npm run create-admin -- <usuário>` | Cria ou redefine a senha de um administrador (`ADMIN_PASSWORD` ou stdin). |

## Integração com o app Android

O teste `test/android-contract.test.ts` roda no CI e protege o acordo entre as duas pontas:

- lê os fontes Kotlin (`DeviceAgent`, `PolicyConfig`, `CommandExecutor`, `ProvisioningActivity`) e confere que os campos JSON que o app envia e lê existem nas respostas reais das rotas (e que o servidor não manda campos de política que o app ignora);
- confere que o QR usa o pacote, o receiver e as extras que o app declara;
- assina uma política com a chave do servidor e a verifica com um programa Java que espelha `PolicySignature.kt` (`KeyFactory "EC"` + `X509EncodedKeySpec` + `SHA256withECDSA`), inclusive os casos de texto adulterado e de outra chave;
- percorre enroll → check-in → comando `install_app` → download autenticado → resultado do comando.

## Segurança

- **Administradores:** senha com scrypt (mínimo de 12 caracteres); sessão em cookie `HttpOnly`, `SameSite=Strict`; toda alteração exige o cabeçalho `x-csrf-token` e passa por checagem de `Origin`. Cinco falhas de login para o mesmo usuário e IP bloqueiam por 15 minutos (contador no Postgres, porque cada instância serverless é independente).
- **Aparelhos:** token de 256 bits guardado só como SHA-256; aposentar o aparelho o revoga. Tokens de enrollment são de uso único e expiram.
- **Políticas:** validadas com lista fechada de campos, assinadas (ECDSA P-256) e entregues como o texto exato assinado. O app embute a chave pública e descarta o que não confere.
- **Cabeçalhos:** CSP restritiva, HSTS, `X-Frame-Options: DENY`; respostas de `/api/*` com `Cache-Control: no-store`.
- **Primeiro acesso:** protegido pelo `SETUP_TOKEN`, com limite de tentativas.

## API

Painel (cookie de sessão; `x-csrf-token` nas alterações): `POST /api/auth/login|logout`, `GET /api/auth/me`, `GET|POST /api/setup`, `GET|PUT /api/policy`, `GET /api/summary`, `GET|POST /api/profiles`, `GET|PUT|DELETE /api/profiles/:id`, `GET|PUT /api/settings/dpc-release`, `GET|POST /api/enrollments` (aceita `installAppIds`), `GET /api/packages`, `DELETE /api/enrollments/:id`, `GET /api/devices`, `GET|PATCH|DELETE /api/devices/:id`, `PUT /api/devices/:id/profile`, `PUT /api/devices/:id/override`, `GET|POST /api/devices/:id/commands`, `GET|POST /api/apps`, `POST /api/apps/upload`, `DELETE /api/apps/:id`, `GET /api/audit`, `GET /api/healthz`.

Aparelhos (`Authorization: Bearer <token>`, exceto no enroll): `POST /api/v1/enroll`, `POST /api/v1/checkin`, `GET /api/v1/apks/:sha256`, `GET /api/v1/app-update/:versionCode` (APK do próprio DPC; o check-in traz `appUpdate` quando há versão nova).

Tipos de comando: `install_app`, `uninstall_app`, `reboot`, `lock_now`, `sync`, `reset_local_password`. Um comando fica `pending` até o próximo check-in, vira `sent` quando entregue e `succeeded`/`failed` quando o aparelho informa o resultado; comandos `sent` sem resultado após 10 minutos são entregues de novo.

## Solução de problemas

- **"POLICY_SIGNING_KEY não está configurada"**: cadastre a variável na Vercel e faça um novo deploy.
- **Login pede o token de configuração e diz que `SETUP_TOKEN` não existe**: defina `SETUP_TOKEN` e publique de novo.
- **O QR não é gerado (409)**: preencha a release do DPC em *Enrollment* (URL do APK, checksum e URL do painel).
- **O aparelho não aparece como online**: online = contato nos últimos 60 minutos. Confira se o endereço do QR responde publicamente (veja a nota sobre Deployment Protection).
- **"Política com assinatura inválida" no aparelho**: o APK foi compilado com outra chave pública. Recompile com a `DPC_POLICY_PUBLIC_KEY` que corresponde ao `POLICY_SIGNING_KEY` do painel.
- **Envio de APK falha**: confirme que o Blob store está ligado ao projeto (`BLOB_READ_WRITE_TOKEN`) e que o arquivo está dentro de `MAX_APK_BYTES`.
