import { readFile,readdir } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import { pool, rows, run, transaction } from './db';
export async function migrate() {
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(80) PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)');
  const files=(await readdir(new URL('./migrations/',import.meta.url))).filter(file=>/^\d+.*\.sql$/i.test(file)).sort();
  for(const file of files){
    const version=file.replace(/\.sql$/i,'');
    const [applied]=await rows(pool,'SELECT version FROM schema_migrations WHERE version=?',[version]);
    if(applied)continue;
    const sql=await readFile(new URL('./migrations/'+file,import.meta.url),'utf8');
    for(const statement of sql.split(';').map(s=>s.trim()).filter(Boolean)) await pool.query(statement);
    await run(pool,'INSERT IGNORE INTO schema_migrations(version) VALUES(?)',[version]);
  }
  await run(pool,"INSERT IGNORE INTO roles(id,name) VALUES (1,'Super Administrator'),(2,'Attendance Officer'),(3,'Milk Collection Officer'),(4,'Read-only Manager')");
  const permissions=['dashboard.read','imports.manage','attendance.manage','employees.manage','users.manage','collection.manage','collection.confirm','reports.read','audit.read','settings.manage'];
  for(const p of permissions) await run(pool,'INSERT IGNORE INTO permissions(code) VALUES(?)',[p]);
  const grants:Record<number,string[]>={1:permissions,2:['dashboard.read','attendance.manage','reports.read'],3:['collection.manage','collection.confirm','dashboard.read','reports.read'],4:['dashboard.read','reports.read']};
  for(const [role,codes] of Object.entries(grants)) for(const code of codes)
    await run(pool,'INSERT IGNORE INTO role_permissions(role_id,permission_id) SELECT ?,id FROM permissions WHERE code=?',[Number(role),code]);
  await run(pool,"INSERT IGNORE INTO shifts(id,code,name) VALUES(1,'MORNING','Morning'),(2,'EVENING','Evening')");
  await run(pool,"INSERT IGNORE INTO shift_rules(shift_id,start_time,end_time,effective_date) VALUES(1,'06:00:00','09:30:00','2000-01-01'),(2,'16:30:00','17:30:00','2000-01-01')");
  await run(pool,"INSERT IGNORE INTO system_settings(setting_key,setting_value) VALUES('general',?)",[JSON.stringify({organisation:'Smart Daily Attendance System',collectionEnabled:true,quantityEnabled:false,allowLateSigning:true})]);
  const existing=await rows(pool,'SELECT id FROM users LIMIT 1');
  if(!existing.length && process.env.BOOTSTRAP_USERNAME && process.env.BOOTSTRAP_PASSWORD) {
    if(process.env.BOOTSTRAP_PASSWORD.length<6||process.env.BOOTSTRAP_PASSWORD.length>72||!/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9])/.test(process.env.BOOTSTRAP_PASSWORD)) throw new Error('Bootstrap password must be 6 to 72 characters and include uppercase, lowercase, a number, and a special character');
    await run(pool,'INSERT INTO users(full_name,username,password_hash,role_id) VALUES(?,?,?,1)',
      ['System Administrator',process.env.BOOTSTRAP_USERNAME,bcrypt.hashSync(process.env.BOOTSTRAP_PASSWORD,12)]);
  }
}
if(process.argv[1] && import.meta.url===new URL('file:///'+process.argv[1].replaceAll('\\','/')).href) {
  migrate().then(()=>console.log('Migrations complete')).catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>pool.end());
}
