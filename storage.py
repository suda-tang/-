"""Durable JSON writes tolerant of Windows readers briefly holding the destination."""
import json,os,time,uuid
from pathlib import Path
def write_json(path,value,optional=False):
 path=Path(path);path.parent.mkdir(parents=True,exist_ok=True);tmp=path.with_name(path.name+'.'+uuid.uuid4().hex+'.tmp')
 # ★ 2026-12-14：写后校验，防磁盘/page cache 异常时写出"全0空洞文件"。
 #   实测三学段样板有 2 个课 JSON 整份变成 \x00（317KB/67KB），课件全丢。
 #   os.replace 是原子的，坏在数据在 tmp 里就没真正落盘。写完先 flush+fsync 再读回
 #   校验：必须是合法 JSON、非空、第一个非空字符不是 \x00。校验失败重试写，最多 3 次。
 payload=json.dumps(value,ensure_ascii=False)
 for w in range(3):
  with open(tmp,'w',encoding='utf-8') as fh:
   fh.write(payload);fh.flush();os.fsync(fh.fileno())
  try:
   raw=tmp.read_bytes()
   if raw and b'\x00' not in raw[:64]:
    json.loads(raw.decode('utf-8'))   # 合法 JSON 才算写成功
    break
  except Exception:
   pass
  if w==2:
   # 三次都写坏：绝不把损坏内容 replace 到正式文件（宁可保留旧文件）
   try:tmp.unlink(missing_ok=True)
   except Exception:pass
   if optional:return False
   raise OSError('写盘校验失败，已放弃写入以保护原文件：'+str(path))
 try:
  for attempt in range(8):
   try:os.replace(tmp,path);return True
   except PermissionError:
    if optional:return False
    time.sleep(.025*(attempt+1))
  if not optional:raise OSError('无法保存任务结果：'+str(path))
 finally:tmp.unlink(missing_ok=True)
 return False
