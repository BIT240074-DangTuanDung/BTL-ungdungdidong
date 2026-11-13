import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { username, password } from '../src/validators';
const db = new PrismaClient();
async function main() {
  const name = username.parse(process.env.ADMIN_USERNAME);
  const secret = password.parse(process.env.ADMIN_PASSWORD);
  // Create only: never promote an existing account or overwrite credentials.
  await db.user.create({data:{username:name,passwordHash:await bcrypt.hash(secret,12),role:'admin',fullName:'Quản trị viên',phone:''}});
  console.log('Đã tạo tài khoản quản trị.');
}
main().catch(()=>{console.error('Không thể tạo tài khoản. Kiểm tra biến ADMIN_USERNAME, ADMIN_PASSWORD, migration và tên tài khoản chưa tồn tại.');process.exitCode=1;}).finally(()=>db.$disconnect());
