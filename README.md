# Rainha DPC

Solução de gestão para dispositivos Android **totalmente gerenciados** (company-owned), em três partes:

| Parte | Pasta | O que faz |
|---|---|---|
| **DPC (app Android)** | `app/` | Device Policy Controller. Roda como *device owner*, bloqueia os apps não permitidos, impede reset/reativação do aparelho e protege as configurações locais com senha. |
| **Painel e API de gestão** | `web/` | Aplicação **Next.js** pensada para a **Vercel**, com o tema da Rainha das Sete. A API (`/api/v1/*`) faz o enrollment, recebe o check-in dos aparelhos, assina e distribui as políticas e enfileira comandos; o painel traz visão geral da frota, enrollment (QR), política global, **perfis de política**, override por aparelho, catálogo de APKs, comandos remotos e auditoria. Dados em Postgres, APKs no Vercel Blob. |

O APK é gerado pela CI do GitHub (`.github/workflows/android-apk.yml`); os testes do painel e do contrato com o app rodam em `.github/workflows/web-tests.yml`. Passo a passo da publicação: [`web/README.md`](web/README.md).

## O que o DPC garante

**Apps.** Com *bloqueio de apps não listados* ligado (padrão), todo app que o administrador não marcou é ocultado do aparelho: ele some do launcher e não pode ser aberto. Só ficam de fora da lista o próprio DPC, o launcher de tela inicial (`de.mm20.launcher2`) e um pequeno conjunto de pacotes que nunca são ocultados para não quebrar o aparelho: telefonia, emergência (discagem de emergência), UI do sistema, Google Play Services e o app **Configurações** (sempre acessível, para poder ligar o Wi-Fi; o que dá para alterar nele é controlado por *configurações críticas*; o Wi-Fi nunca é bloqueado). O modo quiosque (*lock task*) deixa o aparelho em primeiro plano restrito aos apps liberados. Apps instalados depois são ocultados na próxima sincronização.

**Reset, reativação e formatação.** Com *configurações críticas* ligadas, o DPC aplica estas restrições:
- reset de fábrica, reset de rede e modo de segurança (*safe boot*);
- criação/remoção de usuários e mudança de data/hora;
- DNS privado;
- contas, credenciais, VPN, Bluetooth e localização;
- instalação de fontes desconhecidas e desinstalação de apps;
- o próprio DPC e o launcher não podem ser desinstalados (`setUninstallBlocked`).

A depuração USB fica restrita (`DISALLOW_DEBUGGING_FEATURES`, que também esconde as Opções do desenvolvedor) e não depende da política do servidor nem do bloqueio de configurações críticas. Na tela de administração, o cartão **Depuração USB** abre uma janela de 60 minutos guardada no aparelho: ela sobrevive a sair da tela (para ir às Configurações), a sincronizações e a reinicializações. O app tenta ativar sozinho as Opções do desenvolvedor e a depuração; se o Android recusar, o cartão avisa e indica o caminho manual (tocar 7 vezes em "Número da versão"). Ao fim da janela (ou em "Bloquear agora") a restrição volta e o Android desliga a depuração.

**Senha de administrador (local).** A tela de administração do aparelho só abre com a senha local:
- mínimo de 8 caracteres, com letras e números; **símbolos são recomendados** (a senha com símbolo recebe aviso de força menor quando não tem nenhum);
- armazenada como hash PBKDF2 com sal (SHA-256; SHA-1 apenas em Android 7);
- após 5 tentativas erradas, há atraso exponencial (30 s até 15 min);
- o servidor pode **remover** a senha local por comando (`reset_local_password`) para recuperação; quem estiver fisicamente com o aparelho define outra.

**Gestão remota.** Pelo painel é possível:
- inscrever aparelhos por QR code (token de uso único e validade configurável);
- no enrollment, marcar **apps do catálogo para instalar** assim que o aparelho se inscrever (viram comandos `install_app` entregues no primeiro check-in; é assim que se instala o Chrome, que não vem garantido nos coletores RSCJA);
- editar a política global, criar **perfis** (políticas com nome, como "Caixa" ou "Estoque") e atribuí-los a aparelhos ou ao QR de enrollment;
- criar **overrides por aparelho** (JSON parcial sobre o perfil ou a política global, `null` volta ao valor da base);
- registrar APKs no catálogo (envio direto ao Vercel Blob ou URL https) e **instalar/desinstalar** apps remotamente (instalação silenciosa, o aparelho é device owner);
- bloquear a tela, reiniciar, sincronizar agora e redefinir a senha local;
- definir se a tela local do aparelho pode alterar a política (`allowLocalChanges`);
- ver status, apps instalados, histórico de comandos e auditoria.

## Como uma política chega ao aparelho

1. O administrador salva a política global, um perfil ou um override. O servidor valida tudo, calcula a **política efetiva** de cada aparelho (perfil ou global, mais o override) e um *revision* (hash do conteúdo).
2. A política é serializada em JSON canônico e **assinada com ECDSA P-256**. O aparelho recebe o texto exato assinado.
3. No check-in (a cada `checkinIntervalMinutes`, mínimo 15), o DPC verifica a assinatura com a **chave pública embutida no APK**. Assinatura inválida = a política é descartada e a anterior continua valendo.
4. Só depois de verificada a política é gravada e aplicada. O aparelho informa a revisão aplicada; o painel mostra se a política está em dia.

Um aparelho sem conexão continua com a última política válida (*last known good*).

## Fluxo de provisionamento

1. **Painel.** Publique `web/` na Vercel e crie o primeiro administrador (`web/README.md`). O endereço público do painel é o que o aparelho usa para falar com o servidor.
2. **Release.** No painel, em *Enrollment → Release do DPC*, informe a URL HTTPS do APK assinado e o checksum do certificado de assinatura (a CI imprime esse valor no resumo do job). Também dá para fixar esses valores nas variáveis `DPC_APK_URL` e `DPC_APK_CHECKSUM` do projeto na Vercel.
3. **QR.** Em *Enrollment*, gere um QR. Ele contém o APK, o checksum do certificado, a URL do servidor e o token de uso único.
4. **Aparelho.** Restaure de fábrica, toque na tela de boas-vindas (ou use o atalho do fabricante) e escaneie o QR. O aparelho baixa o DPC, vira *device owner*, inscreve-se no servidor e recebe a política.
5. **Senha.** Ao abrir o painel local pela primeira vez, defina a senha de administrador.

> Um aparelho provisionado mas ainda sem política do servidor **não bloqueia apps** até a primeira sincronização, para continuar utilizável sem rede; as restrições de sistema já valem.

## Build

### APK (CI)

O workflow `Build Android APK` compila, assina e publica uma release do GitHub a cada push. Configure no repositório:

| Tipo | Nome | Valor |
|---|---|---|
| Variável | `DPC_POLICY_PUBLIC_KEY` | Chave pública gerada por `npm run gen-keys` em `web/` (não é segredo) |
| Variável | `DPC_SERVER_URL` | URL HTTPS padrão do painel na Vercel (opcional; o QR também informa) |
| Segredo | `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | Keystore de release (mantenha-a sempre a mesma: atualizações exigem a mesma assinatura) |

### Identidade visual do app

As telas do aparelho (início do quiosque, administração local e provisionamento) seguem o painel: Inter (`res/font`, licença OFL em `app/third_party/Inter-OFL.txt`), vermelho `#d40d17` sobre grafite `#0d181d`, cartões claros com borda fina e botões em caixa-alta. Os componentes ficam em `Ui.kt` e as cores em `res/values/colors.xml`. A logo (`res/drawable/logo_white.xml`) e o ícone do app (coroa vermelha sobre grafite, adaptativo em `res/mipmap-anydpi-v26` e PNGs para Android 7) foram convertidos de `web/public/brand/*.svg`.

### Atualização automática do app

Cada build recebe `versionCode = número da execução da CI` (`DPC_VERSION_CODE`) e a release traz, nas notas, uma linha
`<!-- rainha-dpc-update {versionCode, versionName, sha256, size} -->`. Só builds da branch padrão (`master`) viram
release "latest"; as de outras branches saem como pré-lançamento e são ignoradas pelos aparelhos.

1. A cada check-in o aparelho informa seu `appVersionCode`; o painel consulta as releases do GitHub (cache de 5 min) e,
   se houver uma versão maior, responde com `appUpdate` (versão, SHA-256, tamanho e o caminho de download).
2. O DPC baixa o APK do próprio servidor (`/api/v1/app-update/<versionCode>`, que redireciona ao asset da release),
   confere SHA-256 e tamanho e o instala em silêncio (é device owner). O Android só aceita o APK se vier assinado com a
   **mesma chave** do app instalado e com versionCode maior; por isso a keystore da CI não pode mudar.
3. Depois da troca, o app reaplica a política e sincroniza na hora (`MY_PACKAGE_REPLACED`), e o painel mostra a nova versão.

Uma falha (rede, assinatura, espaço) aparece na tela de administração e no painel, e a mesma versão só é tentada de novo
após 6 h. Para fixar a versão de um perfil ou aparelho, desmarque *Atualizar o app Rainha DPC automaticamente* na
política. Aparelhos instalados **antes** deste recurso precisam de uma instalação manual do APK novo (por exemplo,
`adb install -r app-release.apk`; o device owner continua valendo); dali em diante se atualizam sozinhos.

### Local

Requer JDK 17, Android SDK (build-tools 35) e Gradle 8.9+:

```bash
gradle :app:assembleRelease \
  -Pdpc.policyPublicKey="$(cat policy-public-key.txt)" \
  -Pdpc.serverUrl="https://dpc.exemplo.com"
```

Sem `dpc.policyPublicKey`, o APK funciona apenas no modo local e recusa qualquer política remota.

### Testes do painel e da integração com o app

```bash
cd web && npm ci && npm run typecheck && npm test && npm run build
```

`npm test` roda os testes da API contra um Postgres em memória (PGlite) e o **teste de contrato com o app Android**: ele lê os fontes Kotlin (`DeviceAgent`, `PolicyConfig`, `CommandExecutor`, `ProvisioningActivity`), confere cada campo JSON que o app envia e lê contra as respostas reais das rotas, e verifica a assinatura das políticas com o mesmo algoritmo do `PolicySignature.kt` (via JDK; o teste é pulado se não houver `java`).

## Modo local (sem servidor)

O DPC também funciona sem servidor: a política é editada na tela de administração do aparelho e fica salva localmente. Use o `adb` apenas em aparelhos de teste:

```bash
adb shell dpm set-device-owner br.arthur.rainha.dpc/.AdminReceiver
```

O comando falha se o aparelho já tiver contas ou outro device owner. Para QR code offline, use `qr-tools/generate_qr.py` (aceita `--server-url` e `--enrollment-token`).

## Estrutura

```text
app/src/main/java/br/arthur/rainha/dpc/
  PolicyConfig.kt          modelo da política e armazenamento local
  PolicyEngine.kt          aplicação via DevicePolicyManager (bloqueio, restrições, lock task)
  PolicySignature.kt       verificação ECDSA da política
  DeviceAgent.kt           enrollment, check-in, aplicação e relato de resultados
  SyncWorker.kt            agendamento com WorkManager
  ServerClient.kt          HTTPS com o servidor; download de APK com SHA-256
  CommandExecutor.kt       comandos: instalar/desinstalar, reiniciar, bloquear, senha
  InstallResultReceiver.kt resultado assíncrono das instalações silenciosas
  AdminPasswordStore.kt    senha local (PBKDF2 + limitação de tentativas)
  AdminAccess.kt           diálogos de senha
  KioskActivity.kt         HOME gerenciado
  AdminActivity.kt         administração local
  UsbDebugging.kt          janela temporária de depuração USB
  ProvisioningActivity.kt  QR / Setup Wizard
  LocalState.kt            estado de enrollment, revisão aplicada e resultados pendentes
web/                       Next.js (App Router) para a Vercel
  app/api/                 rotas: painel (/api/*) e aparelhos (/api/v1/*)
  app/(admin)/, app/login/ páginas do painel (tema Rainha das Sete)
  lib/                     política, assinatura, Postgres, autenticação
  scripts/                 gen-keys (par de chaves) e create-admin
  test/                    testes da API e contrato com o app
qr-tools/generate_qr.py    QR de provisionamento offline
```

## Limitações (leia antes de implantar)

1. **Recuperação física não é impedida.** Reflash do firmware, modo de recuperação e serviços do fabricante podem contornar qualquer política. Combine com provisionamento zero-touch e controles do fabricante.
2. **Instalação remota exige device owner.** Apps são baixados do próprio servidor e instalados com `PackageInstaller`. Não há Managed Google Play; o catálogo é o APK enviado pelo painel.
3. **Chave de assinatura.** Quem tiver a chave privada de política pode enviar políticas a todos os aparelhos. Guarde-a fora do servidor sempre que possível e tenha backup.
4. **Custom DPC e Play EMM.** Integrações com o Google Play EMM API dependem de aprovação do Android Enterprise e não estão incluídas.
5. **Compatibilidade.** Restrições e comportamento variam entre fabricantes. Teste em aparelhos reais antes da implantação e mantenha um plano de reprovisionamento.
6. **Cache de conexão.** O Android limita a sincronização periódica a 15 minutos e pode atrasá-la em modo Doze. Comandos chegam no próximo check-in.
7. **Falhas de download de APK** marcam o comando como falho; reenvie-o pelo painel.

## Referências

- [Android dedicated devices](https://developer.android.com/work/dpc/dedicated-devices)
- [DevicePolicyManager](https://developer.android.com/reference/android/app/admin/DevicePolicyManager)
- [UserManager restrictions](https://developer.android.com/reference/android/os/UserManager)
- [PackageInstaller](https://developer.android.com/reference/android/content/pm/PackageInstaller)
- [Google TestDPC](https://github.com/googlesamples/android-testdpc) (referência de API)

> Apps liberados por padrão (política nova e modo local): `com.android.launcher3`, `com.rscja.infowedge` e `com.rscja.scanner`. Uma política global já salva não é alterada; use "Adicionar apps padrão" no editor de política.

> **Apps de sistema "Not installed for this user":** o provisionamento padrão do Android remove, para o usuário, os apps de sistema que o fabricante não marca como obrigatórios (Chrome, ferramentas do coletor). O QR gerado pelo painel já inclui `PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED`, e o DPC reinstala/reativa para o usuário (`enableSystemApp`/`installExistingPackage`) qualquer app de sistema que esteja na lista de permitidos. Em cada sincronização, os `install_app` pedidos pelo servidor são baixados e instalados **antes** de a política ser aplicada.

> **Versões de aplicativos:** o catálogo guarda todas as versões de cada pacote (o código da versão ordena e identifica; versões antigas nunca são apagadas ao enviar uma nova). Em **Aplicativos**, "Atualizar aparelhos" envia a versão escolhida aos aparelhos selecionados (por padrão, os que já têm o app, conforme o `versionCode` que o aparelho informa no check-in) e "Rollback" faz o mesmo com uma versão mais antiga. O Android não instala uma versão menor por cima: no rollback o DPC desinstala a versão atual antes (os dados do app no aparelho são apagados) e o painel exige confirmação.

> **Configurações rápidas:** o Android não as mostra em lock task. Com "Desabilitar barra de status" desmarcado, o DPC libera notificações e configurações rápidas e deixa de usar lock task (o modo quiosque só trava o aparelho com a barra desabilitada).
