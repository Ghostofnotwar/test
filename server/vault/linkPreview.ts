import net from 'node:net';
import type { LinkPreview } from './types.ts';

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::'
  ) {
    return true;
  }

  if (net.isIPv4(host)) {
    const parts = host.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  }

  if (net.isIPv6(host)) {
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
      return true;
    }
  }

  return false;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&laquo;/gi, '«')
    .replace(/&raquo;/gi, '»')
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMeta(html: string, key: string): string | undefined {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const p1 = new RegExp(
    `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
    'i'
  );
  const m1 = html.match(p1);
  if (m1?.[1]) return decodeHtmlEntities(m1[1]);

  const p2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`,
    'i'
  );
  const m2 = html.match(p2);
  if (m2?.[1]) return decodeHtmlEntities(m2[1]);

  return undefined;
}

function humanizeUrlTitle(parsed: URL): string {
  const domain = parsed.hostname.replace(/^www\./, '');
  const segs = parsed.pathname
    .split('/')
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    })
    .filter((s) => s.length > 0 && !/^(index\.html?|watch|ru|en)$/i.test(s));

  if (segs.length === 0) return domain;
  const last = segs[segs.length - 1]
    .replace(/\.(html?|php|aspx?|md)$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim();

  if (!last || last.length < 2) return `${domain} / ${segs.join(' / ')}`;
  const capitalized = last.charAt(0).toUpperCase() + last.slice(1);
  return `${capitalized} — ${domain}`;
}

export function buildFallbackPreview(rawUrl: string, reason?: string): LinkPreview {
  const parsed = new URL(rawUrl);
  const domain = parsed.hostname.replace(/^www\./, '');
  return {
    url: parsed.toString(),
    title: humanizeUrlTitle(parsed),
    description:
      reason ?? 'Локальное превью без обращения к сети — можно отредактировать вручную.',
    domain,
    siteName: domain,
    fetchedAt: new Date().toISOString(),
    offlineFallback: true,
  };
}

/**
 * Optionally fetches OpenGraph/title metadata for a URL with strict SSRF protection,
 * timeout, and response size limit. Respects user's local-only privacy setting.
 */
export async function fetchLinkPreview(
  rawUrl: string,
  allowNetwork: boolean
): Promise<LinkPreview> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Некорректный URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Поддерживаются только http:// и https:// ссылки');
  }

  if (isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error('Запросы к локальным и приватным адресам заблокированы');
  }

  if (!allowNetwork) {
    return buildFallbackPreview(
      parsed.toString(),
      'Сетевые запросы отключены в настройках приватности.'
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);

  try {
    const res = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'KonturPKM/1.0 (Local-First Link Preview)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        'Accept-Language': 'ru,en;q=0.8',
      },
    });

    if (!res.ok) {
      return buildFallbackPreview(
        parsed.toString(),
        `Страница вернула статус ${res.status}. Сохранена ссылка без HTML-превью.`
      );
    }

    // Re-check final redirect target against private hosts
    if (res.url) {
      try {
        const finalUrl = new URL(res.url);
        if (isPrivateOrBlockedHost(finalUrl.hostname)) {
          return buildFallbackPreview(parsed.toString());
        }
      } catch {
        // ignore
      }
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('xhtml')) {
      return buildFallbackPreview(parsed.toString(), `Файл (${contentType || 'документ'})`);
    }

    // Read up to 256 KB to keep memory tiny
    const reader = res.body?.getReader();
    let html = '';
    if (reader) {
      const decoder = new TextDecoder('utf-8', { fatal: false });
      let received = 0;
      while (received < 262144) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        received += value.byteLength;
        html += decoder.decode(value, { stream: true });
        if (html.includes('</head>')) break;
      }
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
    } else {
      html = (await res.text()).slice(0, 262144);
    }

    const domain = parsed.hostname.replace(/^www\./, '');
    const titleTagMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title =
      extractMeta(html, 'og:title') ||
      extractMeta(html, 'twitter:title') ||
      (titleTagMatch?.[1] ? decodeHtmlEntities(titleTagMatch[1]) : '') ||
      humanizeUrlTitle(parsed);

    const description =
      extractMeta(html, 'og:description') ||
      extractMeta(html, 'twitter:description') ||
      extractMeta(html, 'description');

    const siteName = extractMeta(html, 'og:site_name') || domain;
    const rawImage = extractMeta(html, 'og:image') || extractMeta(html, 'twitter:image');

    let image: string | undefined;
    if (rawImage) {
      try {
        const imgUrl = new URL(rawImage, parsed.toString());
        if (imgUrl.protocol === 'http:' || imgUrl.protocol === 'https:') {
          image = imgUrl.toString();
        }
      } catch {
        // ignore invalid image URL
      }
    }

    return {
      url: parsed.toString(),
      title: title.slice(0, 240),
      description: description ? description.slice(0, 420) : undefined,
      domain,
      siteName: siteName.slice(0, 80),
      image,
      fetchedAt: new Date().toISOString(),
      offlineFallback: false,
    };
  } catch {
    return buildFallbackPreview(
      parsed.toString(),
      'Не удалось получить HTML-превью (офлайн или ограничение сети). Поля можно заполнить вручную.'
    );
  } finally {
    clearTimeout(timer);
  }
}
