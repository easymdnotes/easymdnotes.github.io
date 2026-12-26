const utf8 = new TextEncoder();
const crcTable=Uint32Array.from({length:256},(_,v)=>{
  for(let bit=0;bit<8;bit++)v=(v&1)?0xedb88320^(v>>>1):v>>>1;
  return v>>>0;
});
function crc32(bytes){
  let crc=0xffffffff;
  for(const byte of bytes)crc=crcTable[(crc^byte)&255]^(crc>>>8);
  return (crc^0xffffffff)>>>0;
}
function header(length){
  const bytes=new Uint8Array(length), view=new DataView(bytes.buffer);
  return {bytes, u16:(i,n)=>view.setUint16(i,n,true),u32:(i,n)=>view.setUint32(i,n,true)};
}
export function zip(files){
  const local=[], central=[];
  let offset=0, centralSize=0;
  for(const {name,bytes} of files){
    const path=utf8.encode(name), sum=crc32(bytes), size=bytes.byteLength;
    const l=header(30), c=header(46);
    l.u32(0,0x04034b50);l.u16(4,20);l.u16(6,0x800);l.u16(12,33);l.u32(14,sum);
    l.u32(18,size);l.u32(22,size);l.u16(26,path.length);
    c.u32(0,0x02014b50);c.u16(4,20);c.u16(6,20);c.u16(8,0x800);c.u16(14,33);
    c.u32(16,sum);c.u32(20,size);c.u32(24,size);c.u16(28,path.length);c.u32(42,offset);
    local.push(l.bytes,path,bytes);central.push(c.bytes,path);
    offset+=30+path.length+size;centralSize+=46+path.length;
  }
  const end=header(22);
  end.u32(0,0x06054b50);end.u16(8,files.length);end.u16(10,files.length);
  end.u32(12,centralSize);end.u32(16,offset);
  return new Blob([...local,...central,end.bytes],{type:"application/zip"});
}
