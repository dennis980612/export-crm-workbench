import assert from 'node:assert/strict';
import { renderPage, renderCards, validCoverData, validateArticle } from './render.mjs';

import {sites} from '../core/common.mjs';
const primary='https://'+sites.orbit.host;
const articles=sites.orbit.prefixes.article,products=sites.orbit.prefixes.product;
const sample={site:'orbit',kind:'product',title:'Example',description:'A short summary.',path:products+'example',image:'/images/face.webp',image_alt:'Item photo',sku:'EX-42',specs:'Pages: 8\nSize：A6\nRatio: 1:3\n:ignore\nunknown',published:'2026-01-01',updated:'2026-02-01T12:00:00Z',body:'## Setup\nRead the guide.\n\n- First\n- Second\n\n## Storage\nKeep the item dry.'};
const schema=html=>JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)[1])['@graph'];
for(const [site,cfg] of Object.entries(sites))for(const [kind,prefix] of Object.entries(cfg.prefixes)){
 const path=prefix+'example'+(site==='meadow'?'/':'');
 const item={...sample,site,kind,path},page=renderPage(item),cards=renderCards([item]);
 const [entity,crumbs]=schema(page);
 const product=kind==='product';
 assert.equal(entity['@type'],product?'Product':'Article');
 assert.equal(entity.url,'https://'+cfg.host+path);
 assert.equal(entity.image,'https://'+cfg.host+'/images/face.webp');
 assert.equal(crumbs.itemListElement.length,3);
 assert(page.includes('<link rel="canonical" href="'+entity.url+'">'));
 assert(page.includes('property="og:url" content="'+entity.url+'"'));
 assert(!page.includes('noindex'));
 assert(!cards.includes('noindex'));
 assert(renderPage(item,{preview:true}).includes('noindex,nofollow'));
 assert(page.includes('href="'+crumbs.itemListElement[1].item+'">← Back'));
 assert(page.includes('<ul><li>First</li><li>Second</li></ul>'));
 assert.equal((page.match(/<h1>/g)||[]).length,1);
 assert.equal(page.includes('EX-42'),product);
 assert.equal(page.includes('1:3'),product);
 assert(!entity.offers&&!entity.review&&!entity.aggregateRating&&!entity.author);
 if(product){assert.equal(entity.additionalProperty.length,3);assert.equal(entity.sku,sample.sku);}
 else {assert(page.includes('On this page'));assert.equal(entity.dateModified,'2026-02-01T12:00:00.000Z');}
 assert(cards.includes('href="'+entity.url+'"'));
}
const injection='</script><script>alert("bad")</script><img src="x" onerror="evil">';
const x={...sample,title:injection,body:'## '+injection+'\n\n- '+injection,sku:injection,image_alt:injection,specs:'Model:'+injection,description:injection};
const html=renderPage(x);
assert.equal(schema(html)[0].name,injection);
for(const output of [html,renderCards([x])]){
 assert(!output.includes('<script>'));
 assert(!output.includes('onerror="evil"'));
 assert(!output.includes('<img src="x"'));
}
for(const image of ['javascript:alert(1)','data:image/svg+xml,x','http://unsafe.invalid/a','//example.org','https://user:pass@example.org/x','/\\evil.test/a','x onerror=alert(1)','data:image/webp;base64,AAAA','https://x.test/"><svg/onload=1>']){
 assert(!renderPage({...sample,image},{preview:true}).includes('class="cover"'));
 assert(!renderCards([{...sample,image}]).includes('<img'));
}
const localWebp='data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
assert(renderPage({...sample,image:localWebp},{preview:true}).includes('src="'+localWebp+'"'));
assert(!renderPage({...sample,image:localWebp}).includes(localWebp));
for(const path of ['/contact/','/products/../../mail','//other.invalid/test','/products/xx?a','/products/%2e%2e','/products/x#y',articles+'x']){
 assert.throws(()=>renderPage({...sample,path}));assert.equal(renderCards([{...sample,path}]),'');
}
assert.match(renderPage({...sample,path:''},{preview:true}),/noindex/);
assert.throws(()=>renderPage({...sample,site:'beacon'}));
assert.throws(()=>renderPage({...sample,site:'constructor'}));
assert.equal(renderCards([]),'');
assert.equal(renderCards([{...sample,status:'draft'}]),'');
for(const state of ['draft','hidden','archived','',null])assert.equal(renderCards([{...sample,state}]),'');
assert(renderCards([{...sample,state:'published'}]).includes('View product'));
const article={...sample,kind:'article',path:articles+'example',title:'Example | '+sites.orbit.name,updated:sample.published};
assert.equal(schema(renderPage(article))[0].name,article.title);
assert(renderPage(article).includes('Published <time'));
assert(renderCards([article]).includes('Published <time'));
for(const updated of ['2026-02-30','2026-01-01T24:00Z','2025-11-30','invalid']){
  assert(!schema(renderPage({...article,updated}))[0].dateModified);
}
const revision={...article,published:'2024-02-29',updated:'2026-01-01T04:00:00+02:00'};
const [rev]=schema(renderPage(revision));
assert.equal(rev.datePublished,'2024-02-29T00:00:00.000Z');
assert.equal(rev.dateModified,'2026-01-01T02:00:00.000Z');
assert.deepEqual(schema(renderPage(revision,{preview:true}))[0],rev);
assert(validCoverData(localWebp));
const extended='data:image/webp;base64,UklGRjQAAABXRUJQVlA4WAoAAAAAAAAAAAAAAAAAVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
assert(validCoverData(extended));
for(const bad of [null,{},localWebp.slice(0,-4),localWebp+'AAAA',localWebp.replace('IBYA','IP8A'),
    extended.replace('WAoAAAAA','WAoAAAAC'),
    localWebp.replace('AQCd','AQAA'),'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYA']){
  assert.equal(validCoverData(bad),false);
  assert(!renderPage({...sample,image:bad},{preview:true}).includes('class="cover"'));
}
const reference='https://example.invalid/a:b?site=abc&job=x';
const specText='  Model  ：  A:B  \r\n\r\nReference: '+reference;
const product=renderPage({...sample,specs:specText,body:'## Front\r\n- One\n- Two\n## Back\nBody'});
assert(product.includes('Reference</th><td>https://example.invalid/a:b?site=abc&amp;job=x</td>'));
assert.deepEqual(schema(product)[0].additionalProperty.map(p=>[p.name,p.value]),[['Model','A:B'],['Reference',reference]]);
assert(product.includes('<ul><li>One</li><li>Two</li></ul><h2 id="section-2">Back</h2><p>Body</p>'));
assert.equal(schema(renderPage({...sample,image:'https://cdn.example.org/圖.webp?v=1&n=2'}))[0].image,'https://cdn.example.org/%E5%9C%96.webp?v=1&n=2');
console.log('PASS all 5 content types, markup, XSS, URL/JSON, preview, paths, empty and draft cards');
const rich={...article,format:'html',title:'Application H1',path:articles+'notes/grid-size/',seo_title:'Page size & selection',canonical:primary+articles+'fit/',robots:'noindex',og_image:'https://cdn.example.org/photo.png',body:'<h2 id="pin">A &amp; B</h2><p class="intro" style="font-size: 17px">Read <strong>this</strong> <a href="/faq/" target="_blank">FAQ</a></p><h2>Fit test</h2><table><tr><th scope="row">Pages</th><td>5</td></tr></table><figure><img src="/sample.jpg" alt="A &amp; B" width="200"><figcaption>Check fit</figcaption></figure><a href="#pin">Back</a>',css:'.intro, p strong { color:#14614b; font-weight:600 } table > tbody {background-color: rgb(255, 255, 255)}',jsonld:JSON.stringify({'@context':'https://schema.org','@type':'FAQPage',name:injection})};
validateArticle(rich,rich.site);
const result=renderPage(rich);
for(const part of ['<title>Page size &amp; selection</title>','<h1>Application H1</h1>','href="'+primary+articles+'fit/"','content="noindex"','content="https://cdn.example.org/photo.png"','[data-td-article] .intro,[data-td-article] p strong','href="'+primary+'/faq/"','target="_blank" rel="noopener noreferrer"','href="#pin"','<h2 id="pin">A &amp; B</h2>','<th scope="row">Pages</th>','src="'+primary+'/sample.jpg"','href="'+primary+articles+'">← Back'])assert(result.includes(part),part);
assert.equal((result.match(/<script/g)||[]).length,2);
assert(!result.includes(injection));
assert.equal(JSON.parse([...result.matchAll(/ld\+json">(.+?)<\/script>/g)][1][1]).name,injection);
assert.equal(schema(result)[0].url,rich.canonical);
assert.equal(schema(result)[0].headline,rich.title);
assert.equal(renderPage({...rich,robots:'index'},{preview:true}).match(/<meta name="robots" content="([^"]+)"/)[1],'noindex,nofollow');
assert(!renderPage({...rich,robots:'index'}).includes('noindex'));
assert(renderPage({...sample,site:'meadow',path:sites.meadow.prefixes.product+'mark/'}).includes('og:site_name"'));
assert(renderCards([rich]).includes(primary+articles+'notes/grid-size/'));
assert.throws(()=>renderPage({...rich,path:articles+'notes/../bad'}));
for(const body of ['<script>alert(1)</script>','<svg onload=alert(1)>','<math><annotation-xml>','<object></object>','<iframe src="https://other.example"></iframe>','<video src="/media">','<img src="/x" onerror="alert(1)">','<img src=//remote.invalid>','<a href="java&#115;cript:alert(1)">bad</a>','<a href="java&#10;script:alert(1)">bad</a>','<img src="data:text/html,abc">','<style>x</style>','<a href="/foo" href="javascript:evil()">evil</a>','<p style="position:fixed">hidden</p>','<p id=content>bad</p>','<h2 id="x">1</h2><h2 id="x">2</h2>','<div><form action="/"></form></div>']){
  assert.throws(()=>validateArticle({...rich,body},rich.site),undefined,body);
  assert.throws(()=>renderPage({...rich,body}),undefined,body);
}
for(const css of ['body{color:red}','p,header{color:red}','.card{background-image:url(//evil.invalid)}','p{color:red}</style><script>1</script>','@import url(x);','p{position:fixed}','p{color:expression(alert(1))}','p{margin:-20px}','p{color:#123}@media{html{color:red}}']){
  assert.throws(()=>validateArticle({...rich,css},rich.site),undefined,css);
}
for(const bad of [{canonical:primary+'.other.invalid/'},{canonical:primary+'/path#section'},{og_image:'javascript:alert(1)'},{robots:'untrusted'},{format:'xml'},{seo_title:'Hi\nThere'},{jsonld:'not json'},{jsonld:'{}'},{jsonld:'{"@type":"Thing","@context":"https://evil.example"}'}]){
  assert.throws(()=>validateArticle({...rich,...bad},rich.site));
}
console.log('PASS SEO, nested routes, custom HTML, scoped CSS, JSON-LD and rejection cases');
