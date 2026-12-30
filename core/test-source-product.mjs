import test from 'node:test';
import assert from 'node:assert/strict';
import {extractProduct,isProductPath,changedProductFields} from './source-product.mjs';

import {sites} from './common.mjs';
const path=site=>sites[site].prefixes.product+'blue-notebook/';
const markup=site=>'<title>Blue notebook | Parts</title><meta name="description" content="Cut &amp; print">'+
  '<link href="https://'+sites[site].host+path(site)+'" rel="canonical">'+
  '<script type="application/ld+json">{"@graph":[{"@type":"ProductGroup","hasVariant":['+
  '{"@type":"Product","sku":"A1","additionalProperty":[{"name":"Pages","value":4}]}]}]}</script>'+
  '<main><nav><a href="/products/">Products</a></nav><h1>Blue <span>notebook</span></h1>'+
  '<p>Sample stationery with a 12 mm spine &amp; elastic band.</p>'+
  '<ul data-td-specs><li><span>Cover</span><span>Blue</span></li></ul>'+
  '<table><tr><th>Weight</th><td>5 g</td></tr></table>'+
  '<img src="/part.webp" alt="Front cover"><img src="javascript:bad"><script>ignored()</script></main>';

test('only owned product path candidates; no relative, translated or external routes',()=>{
  for(const p of ['notebook','series/notebook/','shop/test/book'])
    assert.ok(isProductPath('orbit',sites.orbit.prefixes.product+p));
  for(const p of ['/products/','/products/admin/','/products/../abc','/fr/products/test','/products/a/b/c/d/','/products/x?lang=zh','https://other.invalid/products/part/'])
    assert.equal(isProductPath('meadow',p),false);
  for(const s of ['beacon','constructor','other'])assert.equal(isProductPath(s,path('orbit')),false);
});

test('product text, dimensions, metadata and image changes are distinct, no active markup',async()=>{
  for(const site of ['orbit','meadow']){
    const get=s=>extractProduct(site,path(site),s);
    const html=markup(site),before=await get(html);
    assert.equal(before.title,'Blue notebook');
    assert.equal(before.body,'Sample stationery with a 12 mm spine & elastic band.');
    assert.equal(before.description,'Cut & print');
    assert.equal(before.sku,'sku A1');
    assert.equal(before.image,'https://'+sites[site].host+'/part.webp');
    assert.equal(before.image_alt,'Front cover');
    assert.equal(before.specs,'Weight | 5 g\nCover | Blue\nPages | 4');
    for(const [key,newValue,field] of [['5 g','6 g','规格参数'],['>Blue</span>','>Green</span>','规格参数'],['"A1"','"A2"','产品型号'],
      ['12 mm','14 mm','正文'],['Front cover','Front view','图片说明'],['part.webp','new.webp','产品图片'],['Cut','Face','页面描述']])
      assert.deepEqual(changedProductFields(before,await get(html.replace(key,newValue))),[field]);
    assert.deepEqual(changedProductFields(before,await get(html.replace('Products</a>','Parts</a>').replace('ignored()','ignored2()'))),[]);
  }
});

test('reject collections even when cards have Product markup, unsuitable pages and canonical conflicts',async()=>{
  const html=markup('orbit');
  for(const bad of [html.replace('ProductGroup','ItemList'),html.replace('ProductGroup','CollectionPage'),
    html.replace(sites.orbit.host,'outside.invalid'),html.replace('blue-notebook','other-url'),
    html.replace('Blue <span>notebook</span>','Page not found'),html.replace('application/ld+json','text/javascript'),
    html.replace('{"@graph"','bad:{"@graph"'),html.replace('<main>','<main><h1>Extra heading</h1>')])
    await assert.rejects(extractProduct('orbit',path('orbit'),bad));
});
