export const storageLimit=10_000_000_000;
export async function usage(bucket){
  let cursor,bytes=0;
  do{
    const page=await bucket.list({cursor,limit:1000});
    for(const obj of page.objects)bytes+=obj.size;
    cursor=page.truncated?page.cursor:undefined;
  }while(cursor);
  return bytes;
}
// R2 charges are shared by the account. Use a conservative estimate for other
// buckets without exposing their names or reading any object outside this bucket.
export async function capacity(env){
  const [bytes,report]=await Promise.all([usage(env.BACKUPS),env.ANALYTICS_SQL?.query({
    query:"SELECT bucketName AS bucket, MAX(payloadSizeBytes) AS bytes, MAX(metadataSizeBytes) AS metadata FROM states.r2CombinedStorage WHERE usageReportTimestamp >= $start GROUP BY bucket LIMIT 1000",
    params:{start:new Date(Date.now()-86400000).toISOString()}
  }).catch(()=>null)]);
  const rows=report?.data;
  if(!Array.isArray(rows)||!rows.some(x=>x.bucket===(env.BUCKET_NAME||'community-files'))||
    rows.some(r=>![r.bytes,r.metadata].every(n=>Number.isSafeInteger(+n)&&+n>=0)))return {bytes,estimate:null};
  const estimate=rows.reduce((n,x)=>n+Number(x.metadata)+(x.bucket===(env.BUCKET_NAME||'community-files')?0:Number(x.bytes)),bytes);
  return {bytes,estimate};
}
