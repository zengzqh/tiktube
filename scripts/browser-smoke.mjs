// Optional UI check: npm install --no-save --package-lock=false @sparticuz/chromium playwright-core
// Runs against npm run dev; blocks external requests, so this does not test real-site playback.
import chromium from '@sparticuz/chromium';
import { chromium as pw } from 'playwright-core';
const browser = await pw.launch({ executablePath: await chromium.executablePath(), args: chromium.args, headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors=[]; page.on('pageerror', e=>errors.push(String(e)));
await page.route('**/*', route => route.request().url().startsWith('http://localhost:5173') ? route.continue() : route.abort());
await page.goto('http://localhost:5173');
await page.getByText('跳过，随机推荐').click();
for (const name of ['抖音','bilibili','快手']) {
  await page.getByRole('button', {name: new RegExp(name+'.*电脑网页')}).click();
  await page.getByRole('button',{name:'收藏', exact:true}).click();
  await page.getByText('列表还是空的').waitFor();
  await page.getByRole('button',{name:'返回主页'}).click();
}
await page.getByRole('button',{name:/长视频.*YouTube/}).click();
await page.getByRole('button',{name:'媒体库',exact:true}).click();
await page.getByRole('button',{name:'新建列表',exact:true}).click();
await page.getByRole('textbox',{name:'列表名称'}).fill('音乐测试');
await page.getByRole('button',{name:'创建',exact:true}).click();
await page.getByText('音乐测试',{exact:true}).waitFor();
await page.getByText('音乐测试',{exact:true}).click();
await page.getByRole('button',{name:'重命名列表'}).click();
await page.getByRole('textbox',{name:'列表名称'}).fill('测试改名');
await page.getByRole('button',{name:'保存',exact:true}).click();
await page.getByText('测试改名',{exact:true}).last().waitFor();
page.on('dialog', d=>d.accept());
await page.getByRole('button',{name:'删除列表'}).click();
await page.getByRole('button',{name:'新建列表',exact:true}).waitFor();
await page.getByRole('button',{name:'返回主页'}).click();
await page.getByRole('button',{name:/短视频.*TikTok/}).click();
await page.getByRole('button',{name:'清屏',exact:true}).first().waitFor();
await page.getByRole('button',{name:'清屏',exact:true}).first().click();
await page.getByLabel('显示操作栏',{exact:true}).first().waitFor();
await page.getByLabel('显示操作栏',{exact:true}).first().click({position:{x:180,y:260}});
await page.getByRole('button',{name:'清屏',exact:true}).first().waitFor();
await page.setViewportSize({width:844,height:390});
await page.getByLabel('显示操作栏',{exact:true}).first().waitFor();
await page.getByLabel('显示操作栏',{exact:true}).first().click({position:{x:400,y:180}});
await page.getByRole('button',{name:'清屏',exact:true}).first().waitFor();
await page.setViewportSize({width:390,height:844});
await page.getByRole('button',{name:'清屏',exact:true}).first().waitFor();
if(errors.length) throw Error(errors.join('\n'));
console.log('Browser smoke passed: five entry points, saved tabs, custom list create/rename/delete, back navigation, TikTok clean/reveal and rotation.');
await browser.close();
