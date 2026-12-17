# API de presentes

`GET /v1/gift` retorna uma lista JSON pública. `locale` aceita tags BCP 47. A seleção tenta a variante disponível, segue para o idioma base e usa inglês como último fallback. O campo `language` identifica o catálogo entregue. `region` preserva o mercado de cada registro quando a origem informa esse dado.

Os quatro catálogos versionados em `data/gifts/` mantêm as traduções, a ordem e os dados de comunidade. Para importar uma nova coleta, substitua o catálogo do idioma correspondente e rode `npm run build`. A validação do build rejeita IDs duplicados, links fora do CDN e respostas que ultrapassam os limites do desktop.

Use `node scripts/refresh-gift-images.mjs [giftId]` para atualizar os links antes de publicar. Com um ID, o comando verifica o link em cada catálogo que contém o presente. Sem ID, verifica os presentes que também aparecem na lista direta do TikTok. Quando o original falha, o comando procura um WebP válido entre os links que o TikTok oferece para o mesmo ID. Os arquivos de imagem ficam no CDN. IDs sem link válido são listados para investigação. A consulta direta pode retornar o catálogo-base em vários mercados, por isso o comando preserva os nomes, descrições e regiões de cada coleta.

Depois do deploy, valide a API com `GIFT_API_ORIGIN=https://streamerspace.com.br node --test tests/gift-catalog.test.mjs`. Antes de distribuir o Desktop 1.60.0, valide em uma instalação limpa a troca de idioma, a busca, a rolagem, o download de uma imagem e a exibição no overlay. Reabra o app offline e confirme que os idiomas já baixados continuam disponíveis.
