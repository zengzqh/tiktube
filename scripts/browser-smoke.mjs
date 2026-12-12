// Optional UI check: npm install --no-save --package-lock=false @sparticuz/chromium playwright-core
// Runs against npm run dev; blocks external requests, so this does not test real-site playback.
import chromium from '@sparticuz/chromium';
import { chromium as pw } from 'playwright-core';
const browser = await pw.launch({ executablePath: await chromium.executablePath(), args: chromium.args, headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors=[]; page.on('pageerror', e=>errors.push(String(e)));
await page.route('**/*', route => {
  const url = route.request().url();
  if (url.includes('/aweme/v1/web/tab/feed/')) return route.fulfill({json:{aweme_list:[
    {aweme_id:'123456789012345',desc:'抖音夹具一 #音乐',author:{nickname:'抖音作者一',sec_uid:'sec_dy_1'},statistics:{digg_count:100,play_count:1000},video:{play_addr:{url_list:['https://v.douyinvod.com/one.mp4']}}},
    {aweme_id:'123456789012346',desc:'抖音夹具二 #舞蹈',author:{nickname:'抖音作者二',sec_uid:'sec_dy_2'},statistics:{digg_count:200,play_count:2000},video:{play_addr:{url_list:['https://v.douyinvod.com/two.mp4']}}}
  ]}});
  if (url.includes('/aweme/v1/web/general/search/') || url.includes('/aweme/v1/web/search/item/')) return route.fulfill({json:{data:[
    {aweme_info:{aweme_id:'123456789012347',desc:'抖音搜索结果 #美食',author:{nickname:'美食达人',sec_uid:'sec_food'},statistics:{digg_count:555,play_count:8888},video:{play_addr:{url_list:['https://v.douyinvod.com/s1.mp4']}}}}
  ],has_more:false}});
  if (url.includes('www.kuaishou.com/graphql')) {
    const body = route.request().postData() || '';
    if (body.includes('visionSearchPhoto')) {
      return route.fulfill({json:{data:{visionSearchPhoto:{feeds:[
        {author:{id:'ks_u_s1',name:'快手搜索作者'},photo:{id:'abcdef14',caption:'快手搜索结果 #旅行',likeCount:321,viewCount:4321,photoUrl:'https://v.kwaivideo.com/s1.mp4'}}
      ],pcursor:'no_more'}}}});
    }
    return route.fulfill({json:{data:{visionRecommend:{feeds:[
      {author:{id:'ks_u_1',name:'快手作者一'},photo:{id:'abcdef12',caption:'快手夹具一 #搞笑',viewCount:1200,photoUrl:'https://v.kwaivideo.com/one.mp4'}},
      {author:{id:'ks_u_2',name:'快手作者二'},photo:{id:'abcdef13',caption:'快手夹具二 #日常',viewCount:2400,photoUrl:'https://v.kwaivideo.com/two.mp4'}}
    ],pcursor:'no_more'}}}});
  }
  return url.startsWith('http://localhost:5173') ? route.continue() : route.abort();
});
await page.goto('http://localhost:5173');
await page.getByRole('status', {name:'轻看启动中'}).waitFor({state:'detached'});
if (await page.getByText('选择你喜欢的类型').count()) throw Error('Unexpected onboarding');
await page.getByRole('button',{name:'设置',exact:true}).click();
await page.getByRole('dialog',{name:'设置'}).getByText('我喜欢的类型',{exact:true}).waitFor();
await page.getByRole('dialog',{name:'设置'}).getByRole('button',{name:/音乐/}).click();
await page.getByRole('button',{name:'关闭',exact:true}).click();

// Test TikTok-style Douyin & Kuaishou (swipe feed, search tabs, saved, me, clean-screen)
for (const name of ['抖音','快手']) {
  await page.getByRole('button', {name: new RegExp(name+'.*TikTok 风格')}).click();
  const feed = page.getByLabel('上下滑动视频流');
  await feed.waitFor();
  await feed.evaluate(el => { el.scrollTop = el.clientHeight; });
  await page.getByRole('heading',{name: new RegExp(name+'夹具二')}).waitFor();
  await page.getByRole('button',{name:'搜索',exact:true}).click();
  await page.getByLabel('搜索视频或粘贴完整视频链接').fill('美食');
  await page.getByRole('button',{name:'搜索',exact:true}).click();
  await page.getByText(new RegExp(name+'搜索结果')).waitFor();
  await page.getByRole('button',{name:'用户',exact:true}).click();
  await page.getByRole('button',{name:'话题',exact:true}).click();
  await page.getByRole('button',{name:'返回',exact:true}).click();
  await page.getByRole('button',{name:'收藏', exact:true}).last().click();
  await page.getByText('「收藏」里还没有视频').waitFor();
  await page.getByRole('button',{name:'我', exact:true}).click();
  await page.getByText('我的主页 · ' + name).waitFor();
  await page.getByRole('button',{name:'返回主页'}).click();
}

// Test bilibili desktop wrapper
await page.getByRole('button', {name: /bilibili.*电脑网页/}).click();
await page.getByRole('button',{name:'收藏', exact:true}).last().click();
await page.getByText('列表还是空的').waitFor();
await page.getByRole('button',{name:'返回主页'}).click();

// Test YouTube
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

// Test TikTok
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
console.log('Browser smoke passed: five entry points, TikTok-style Douyin/Kuaishou feeds & search, saved tabs, custom list create/rename/delete, back navigation, TikTok clean/reveal and rotation.');
await browser.close();
