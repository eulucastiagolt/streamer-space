# Google Cloud TTS no site

## Painel e desenvolvimento

Em /admin/apis/ o contador de TTS vem do Neon do ambiente atual. O YouTube
usa um total diário atualizado junto à reserva existente (migração 016).
Cada tentativa de stream inclui a consulta de vídeo. A estimativa pode
superestimar tentativas interrompidas e não inclui usos fora do ambiente.
O limite padrão de 10.000 unidades pode ser ajustado em YOUTUBE_DAILY_QUOTA.

Em desenvolvimento, nunca copie para o Neon local a linha de produção.
Só ative uma cota local após descontar a parcela inteira do saldo em produção.
Uma restauração do banco de desenvolvimento exige nova conferência do consumo.
Execute node tests/google-local.mjs para testar a autenticação local e acrescente
--live para consumir a parcela de teste com duas sínteses reais.

O servidor usa STREAMER_SPACE_OFFICIAL_YOUTUBE_API_KEY. A chave precisa permitir
Text-to-Speech e YouTube. Nunca inclua a chave no aplicativo.

## Antes de liberar o mês

1. Confirme a [franquia do SKU](https://cloud.google.com/text-to-speech/pricing)
   e o período de cobrança. O controle considera 4 milhões de caracteres,
   com 200 mil de margem, e vira o mês no horário do Pacífico.
2. Garanta um limite superior para **todo** o uso fora desta tabela, inclusive
   Standard e WaveNet, outras chaves, projetos que compartilham a franquia,
   consumo anterior e futuro. Uma estimativa baseada só no relatório parcial
   de faturamento não basta. Sem garantia, deixe o mês sem registro.
3. Com a função de administração no Neon, insira em ss_tts_monthly o primeiro
   dia do mês em month_start, o teto externo em external_ceiling e a validade
   da confirmação em verified_until. Mantenha os demais valores padrão.
   Para suspender, antecipe verified_until. Nunca zere reserved nem recrie
   a linha do mês. Cada requisição reserva bytes UTF-8 antes do envio,
   inclusive se a resposta se perder.
4. Com Bearer de uma conta de teste, faça dois POSTs diretos em
   /api/v1/integrations/tts/free, um para cada voz pt-BR-Standard-A e
   pt-BR-Standard-B. Use JSON como no exemplo abaixo. Confira o áudio MP3
   e googleTtsFree em /api/v1/integrations/multichat/config antes de distribuir
   o desktop. O indicador só liga após as duas sínteses e consulta ao catálogo.

    {"text":"Olá","languageCode":"pt-BR","voice":"pt-BR-Standard-A","rate":1}

O esgotamento fica registrado até a virada do mês. Um novo mês exige nova
confirmação e validação. O site não lê o faturamento externo automaticamente.
