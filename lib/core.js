'use strict';

const crypto = require('crypto');
const demoProducts = require('../demo-products.json');

const env = process.env;

const ebayConfig = {
  clientId: env.EBAY_CLIENT_ID || '',
  clientSecret: env.EBAY_CLIENT_SECRET || '',
  marketplaceId: env.EBAY_MARKETPLACE_ID || 'EBAY_US',
  sandbox: env.EBAY_SANDBOX != null
    ? String(env.EBAY_SANDBOX).toLowerCase() === 'true'
    : true
};
const ebayEnabled = Boolean(
  String(ebayConfig.clientId).trim() && String(ebayConfig.clientSecret).trim()
);
const ebaySandbox = ebayConfig.sandbox;
// api.sandbox.ebay.com 在部分网络下不可达，open.api.sandbox.ebay.com 是同一套 Sandbox 服务入口。
const ebayBaseUrl = ebaySandbox ? 'https://open.api.sandbox.ebay.com' : 'https://api.ebay.com';

const targetConfig = {
  enabled: env.TARGET_ENABLED != null
    ? String(env.TARGET_ENABLED).toLowerCase() !== 'false'
    : true,
  apiKey: env.TARGET_API_KEY || '9f36aeafbe60771e321a7cc95a78140772ab3e96',
  pricingStoreId: env.TARGET_PRICING_STORE_ID || '3991'
};
const targetEnabled = targetConfig.enabled !== false && Boolean(String(targetConfig.apiKey).trim());
const preferredProvider = String(env.SEARCH_PROVIDER || 'auto').toLowerCase();

let ebayToken = null;
let ebayTokenExpiresAt = 0;
let rateCache = null;
let rateCacheAt = 0;

function decodeEntities(value) {
  return String(value == null ? '' : value)
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&trade;/gi, '™')
    .replace(/&reg;/gi, '®')
    .replace(/&#x([0-9a-f]+);/gi, function (m, hex) {
      return String.fromCodePoint(parseInt(hex, 16));
    })
    .replace(/&#(\d+);/g, function (m, num) {
      return String.fromCodePoint(parseInt(num, 10));
    });
}

function mapEbayItem(item) {
  const price = item.price && item.price.value != null ? Number(item.price.value) : null;
  let shipping = null;
  if (item.shippingOptions && item.shippingOptions[0] &&
      item.shippingOptions[0].shippingCost &&
      item.shippingOptions[0].shippingCost.value != null) {
    const n = Number(item.shippingOptions[0].shippingCost.value);
    if (Number.isFinite(n)) shipping = n;
  }
  const image =
    (item.image && item.image.imageUrl) ||
    (item.thumbnailImages && item.thumbnailImages[0] && item.thumbnailImages[0].imageUrl) ||
    '';
  return {
    id: item.itemId || '',
    title: decodeEntities(item.title || ''),
    price,
    currency: (item.price && item.price.currency) || 'USD',
    shipping,
    condition: item.condition || '',
    seller: (item.seller && item.seller.username) || '',
    sellerFeedback: (item.seller && item.seller.feedbackPercentage) || '',
    location: (item.itemLocation && item.itemLocation.country) || '',
    image,
    url: item.itemWebUrl || '',
    buyingOptions: Array.isArray(item.buyingOptions) ? item.buyingOptions : [],
    source: 'ebay'
  };
}

async function getEbayToken() {
  if (ebayToken && Date.now() < ebayTokenExpiresAt - 60000) return ebayToken;
  const basic = Buffer.from(
    String(ebayConfig.clientId).trim() + ':' + String(ebayConfig.clientSecret).trim()
  ).toString('base64');
  const res = await fetch(ebayBaseUrl + '/identity/v1/oauth2/token', {
    method: 'POST',
    headers: {
      'Authorization': 'Basic ' + basic,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: 'grant_type=client_credentials&scope=' + encodeURIComponent('https://api.ebay.com/oauth/api_scope'),
    signal: AbortSignal.timeout(20000)
  });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch (e) {}
  if (!res.ok) {
    throw new Error(data.error_description || data.error || ('eBay 授权失败 (' + res.status + ')'));
  }
  if (!data.access_token) throw new Error('eBay 没有返回 access_token');
  ebayToken = data.access_token;
  ebayTokenExpiresAt = Date.now() + (Number(data.expires_in) || 7200) * 1000;
  return ebayToken;
}

async function searchEbay(query, limit) {
  const token = await getEbayToken();
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  const url = ebayBaseUrl + '/buy/browse/v1/item_summary/search?' + params.toString();
  const res = await fetch(url, {
    headers: {
      'Authorization': 'Bearer ' + token,
      'X-EBAY-C-MARKETPLACE-ID': ebayConfig.marketplaceId,
      'Accept': 'application/json'
    },
    signal: AbortSignal.timeout(20000)
  });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch (e) {}
  if (!res.ok) {
    const msg = (data.errors && data.errors[0] && data.errors[0].message) ||
      data.error || ('eBay 搜索失败 (' + res.status + ')');
    throw new Error(msg);
  }
  return (data.itemSummaries || [])
    .map(mapEbayItem)
    .filter(function (item) {
      if (!item.title || item.price == null) return false;
      if (item.buyingOptions.length && item.buyingOptions.indexOf('FIXED_PRICE') === -1) return false;
      return true;
    })
    .slice(0, limit);
}

function mapTargetItem(product) {
  const item = product.item || {};
  const desc = item.product_description || {};
  const enrichment = item.enrichment || {};
  const imageInfo = enrichment.image_info || {};
  const primary = imageInfo.primary_image || {};
  const price = product.price || {};
  const current = price.current_retail != null ? Number(price.current_retail) : null;
  const regular = price.reg_retail != null ? Number(price.reg_retail) : null;
  const ratingInfo = product.ratings_and_reviews &&
    product.ratings_and_reviews.statistics &&
    product.ratings_and_reviews.statistics.rating;
  return {
    id: product.tcin || '',
    title: decodeEntities(desc.title || ''),
    price: current,
    currency: 'USD',
    shipping: null,
    condition: '新品',
    seller: 'Target',
    sellerFeedback: '',
    rating: ratingInfo ? Number(ratingInfo.average) : null,
    ratingCount: ratingInfo ? Number(ratingInfo.count) : null,
    location: '美国 Target',
    image: primary.url || '',
    url: enrichment.buy_url || '',
    buyingOptions: ['FIXED_PRICE'],
    source: 'target',
    wasPrice: (regular != null && current != null && regular > current) ? regular : null
  };
}

async function searchTarget(query, limit) {
  const params = new URLSearchParams({
    key: targetConfig.apiKey,
    keyword: query,
    channel: 'WEB',
    count: String(Math.min(limit, 24)),
    default_purchasability_filter: 'true',
    offset: '0',
    page: '/s/' + query,
    platform: 'desktop',
    pricing_store_id: targetConfig.pricingStoreId,
    visitor_id: crypto.randomBytes(16).toString('hex').toUpperCase()
  });
  const url = 'https://redsky.target.com/redsky_aggregations/v1/web/plp_search_v2?' + params.toString();
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
      'Accept': 'application/json',
      'Referer': 'https://www.target.com/s?searchTerm=' + encodeURIComponent(query)
    },
    signal: AbortSignal.timeout(20000)
  });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch (e) {}
  if (!res.ok) {
    const msg = (data.error && (data.error.message || data.error)) ||
      data.message || ('Target 搜索失败 (' + res.status + ')');
    throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  const products = (data.data && data.data.search && data.data.search.products) || [];
  const accessoryWords = ['case', 'cover', 'protector', 'screen', 'charger', 'cable', 'adapter', 'skin', 'sleeve', 'holder', 'mount', 'stand', 'wallet', 'strap', 'band', 'lens'];
  const queryLower = query.toLowerCase();
  const queryHasAccessory = accessoryWords.some(function (word) { return queryLower.indexOf(word) >= 0; });
  const seen = {};
  const mapped = products
    .map(mapTargetItem)
    .filter(function (item) {
      if (!item.title || item.price == null) return false;
      if (seen[item.id]) return false;
      seen[item.id] = true;
      return true;
    });
  if (!queryHasAccessory) {
    mapped.sort(function (a, b) {
      const aAcc = accessoryWords.some(function (word) { return a.title.toLowerCase().indexOf(word) >= 0; }) ? 1 : 0;
      const bAcc = accessoryWords.some(function (word) { return b.title.toLowerCase().indexOf(word) >= 0; }) ? 1 : 0;
      return aAcc - bAcc;
    });
  }
  return mapped.slice(0, limit);
}

function searchDemo(query, limit) {
  const needle = String(query || '').trim().toLowerCase();
  return demoProducts
    .filter(function (p) {
      if (!needle) return true;
      return (p.name + ' ' + p.brand + ' ' + p.category + ' ' + p.spec).toLowerCase().indexOf(needle) >= 0;
    })
    .slice(0, limit)
    .map(function (p) {
      return {
        id: p.id,
        title: p.name,
        price: Number(p.base),
        currency: 'USD',
        shipping: 0,
        condition: '演示数据',
        seller: 'PriceScope',
        sellerFeedback: '',
        location: '',
        image: p.image,
        url: p.url,
        buyingOptions: ['FIXED_PRICE'],
        source: 'demo'
      };
    });
}

function getHealth() {
  return {
    ok: true,
    ebay: ebayEnabled,
    sandbox: ebaySandbox,
    target: targetEnabled,
    preferredProvider: preferredProvider,
    demo: !ebayEnabled && !targetEnabled,
    rateSource: 'Frankfurter/ECB',
    time: new Date().toISOString()
  };
}

async function getRate() {
  if (rateCache && Date.now() - rateCacheAt < 60 * 60 * 1000) return rateCache;
  try {
    const res = await fetch('https://api.frankfurter.app/latest?from=USD&to=CNY', {
      headers: { 'User-Agent': 'PriceScope/1.0' },
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) throw new Error('汇率接口 HTTP ' + res.status);
    const data = await res.json();
    const rate = data.rates && Number(data.rates.CNY);
    if (!Number.isFinite(rate) || rate <= 0) throw new Error('汇率接口缺少 CNY');
    rateCache = {
      base: 'USD',
      quote: 'CNY',
      rate: rate,
      date: data.date || null,
      source: 'Frankfurter/ECB',
      fetchedAt: new Date().toISOString()
    };
    rateCacheAt = Date.now();
    return rateCache;
  } catch (e) {
    return {
      base: 'USD',
      quote: 'CNY',
      rate: 7.24,
      date: null,
      source: 'fallback',
      fetchedAt: new Date().toISOString(),
      warning: '实时汇率获取失败，已使用默认汇率：' + e.message
    };
  }
}

async function search(query, limit, requestedProvider) {
  const q = String(query || '').trim();
  const n = Math.min(Math.max(Number.isFinite(Number(limit)) ? Math.floor(Number(limit)) : 24, 1), 50);
  if (!q) return { status: 400, body: { error: '请输入搜索关键词' } };
  const fetchedAt = new Date().toISOString();
  const requested = String(requestedProvider || '').toLowerCase();

  let useEbay = false;
  let useTarget = false;
  if (requested === 'ebay') {
    if (ebayEnabled) useEbay = true;
    else if (targetEnabled) useTarget = true;
  } else if (requested === 'target') {
    if (targetEnabled) useTarget = true;
    else if (ebayEnabled) useEbay = true;
  } else if (preferredProvider === 'ebay') {
    if (ebayEnabled) useEbay = true;
    else if (targetEnabled) useTarget = true;
  } else if (preferredProvider === 'target') {
    if (targetEnabled) useTarget = true;
    else if (ebayEnabled) useEbay = true;
  } else {
    if (ebayEnabled) useEbay = true;
    else if (targetEnabled) useTarget = true;
  }

  let warning = '';
  if (useEbay) {
    try {
      const items = await searchEbay(q, n);
      return {
        status: 200,
        body: { source: 'ebay', query: q, count: items.length, items: items, fetchedAt: fetchedAt }
      };
    } catch (e) {
      console.error('[eBay] ' + e.message);
      if (targetEnabled) {
        useTarget = true;
        warning = 'eBay 实时接口调用失败，已切换到 Target：' + e.message;
      } else {
        const items = searchDemo(q, n);
        return {
          status: 200,
          body: {
            source: 'demo', query: q, count: items.length, items: items, fetchedAt: fetchedAt,
            warning: 'eBay 实时接口调用失败，已回退到演示数据：' + e.message
          }
        };
      }
    }
  }

  if (useTarget) {
    try {
      const items = await searchTarget(q, n);
      const body = { source: 'target', query: q, count: items.length, items: items, fetchedAt: fetchedAt };
      if (warning) body.warning = warning;
      return { status: 200, body: body };
    } catch (e) {
      console.error('[Target] ' + e.message);
      const items = searchDemo(q, n);
      return {
        status: 200,
        body: {
          source: 'demo', query: q, count: items.length, items: items, fetchedAt: fetchedAt,
          warning: 'Target 实时接口调用失败，已回退到演示数据：' + e.message
        }
      };
    }
  }

  const items = searchDemo(q, n);
  return {
    status: 200,
    body: {
      source: 'demo', query: q, count: items.length, items: items, fetchedAt: fetchedAt,
      warning: '未配置 eBay / Target 实时数据源，当前显示本地演示数据。'
    }
  };
}

module.exports = { getHealth, getRate, search };
