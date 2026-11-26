import { Bot, InlineKeyboard, Keyboard, type Context } from 'grammy';
import { recommend } from '../ai/recommend.js';
import { config } from '../core/config.js';
import { query } from '../core/db.js';
import {
  districtCategories, getMenu, getPlace, listCategories, listDistrictsWithIds, listRegions, logEvent, searchPlaces,
} from '../core/places.js';
import { esc, PAGE, placeCard, placeListKeyboard } from './render.js';

const BTN = {
  ai: '🤖 AI maslahat',
  near: '📍 Yaqin joylar',
  cats: '🗂 Kategoriyalar',
  regions: '🗺 Hududlar',
  add: "➕ Joy qo'shish",
};

const mainMenu = new Keyboard().text(BTN.ai).text(BTN.near).row().text(BTN.cats).text(BTN.regions).row().text(BTN.add).resized();

const WELCOME =
  "Assalomu alaykum! 👋\n\nMen O'zbekiston bo'ylab dam olish joyini tanlashga yordam beraman: " +
  "qadamjolar, tarixiy obidalar, tabiat, bog'lar, hayvonot bog'lari, ko'ngilochar joylar, restoran va mehmonxonalar.\n\n" +
  "Shunchaki nima kerakligini yozing, masalan:\n" +
  "• <i>Shanba kuni bolalar bilan Toshkentda boriladigan joy</i>\n" +
  "• <i>Chimyon atrofida tog'da dam olish</i>\n" +
  "• <i>Samarqanddagi ziyoratgohlar</i>";

// Joylashuv so'ralganda oxirgi savolni eslab turamiz (MVP uchun xotirada)
const pendingNear = new Map<number, string>();

async function touchUser(ctx: Context) {
  if (!ctx.from) return;
  await query(
    `INSERT INTO bot_users (telegram_id) VALUES ($1)
     ON CONFLICT (telegram_id) DO UPDATE SET last_seen = now()`,
    [ctx.from.id],
  ).catch(() => {});
}

async function sendRecommendation(ctx: Context, text: string, lat?: number, lon?: number) {
  await ctx.replyWithChatAction('typing');
  const r = await recommend({ text, lat, lon, lang: 'uz', channel: 'bot' });
  if (r.needLocation && ctx.from) {
    pendingNear.set(ctx.from.id, text);
    await ctx.reply(esc(r.message), {
      parse_mode: 'HTML',
      reply_markup: new Keyboard().requestLocation('📍 Joylashuvni yuborish').row().text('⬅️ Menyu').resized().oneTime(),
    });
    return;
  }
  const kb = new InlineKeyboard();
  for (const p of r.places) kb.text(`${p.category.icon ?? '📍'} ${p.name}`.slice(0, 60), `p:${p.id}`).row();
  await ctx.reply(esc(r.message), { parse_mode: 'HTML', reply_markup: r.places.length ? kb : undefined });
}

export function createBot(token = config.telegramToken) {
  const bot = new Bot(token);

  bot.use(async (ctx, next) => {
    touchUser(ctx);
    await next();
  });

  bot.command('start', (ctx) => ctx.reply(WELCOME, { parse_mode: 'HTML', reply_markup: mainMenu }));
  bot.command('help', (ctx) => ctx.reply(WELCOME, { parse_mode: 'HTML', reply_markup: mainMenu }));
  bot.hears('⬅️ Menyu', (ctx) => ctx.reply('Asosiy menyu', { reply_markup: mainMenu }));

  bot.hears(BTN.ai, (ctx) =>
    ctx.reply(
      "Qanday dam olish kerakligini erkin yozing: kim bilan, qayerda, qancha byudjet, nima yoqadi.\n\n" +
        "Masalan: <i>4 kishimiz, 2 ta bola bor, 300 ming so'mgacha, Toshkent atrofida</i>",
      { parse_mode: 'HTML' },
    ),
  );

  bot.hears(BTN.near, (ctx) =>
    ctx.reply('Joylashuvingizni yuboring — 10 km atrofdagi joylarni ko‘rsataman.', {
      reply_markup: new Keyboard().requestLocation('📍 Joylashuvni yuborish').row().text('⬅️ Menyu').resized().oneTime(),
    }),
  );

  bot.on('message:location', async (ctx) => {
    const { latitude: lat, longitude: lon } = ctx.message.location;
    const pending = ctx.from ? pendingNear.get(ctx.from.id) : undefined;
    if (pending && ctx.from) {
      pendingNear.delete(ctx.from.id);
      await ctx.reply('Rahmat! Qidiryapman…', { reply_markup: mainMenu });
      return sendRecommendation(ctx, pending, lat, lon);
    }
    const res = await searchPlaces({ lat, lon, radiusKm: 10, limit: PAGE });
    if (!res.items.length) return ctx.reply('10 km atrofda hozircha bazada joy yo‘q.', { reply_markup: mainMenu });
    await ctx.reply('Eng yaqin joylar:', { reply_markup: mainMenu });
    await ctx.reply(`Topildi: ${res.total} ta`, {
      reply_markup: placeListKeyboard(res.items, Math.min(res.total, PAGE), 0, 'near'),
    });
  });

  bot.hears(BTN.cats, async (ctx) => {
    const cats = (await listCategories('uz')).filter((c: any) => c.count > 0);
    const kb = new InlineKeyboard();
    cats.forEach((c: any, i: number) => {
      kb.text(`${c.icon ?? ''} ${c.name} (${c.count})`, `cat:${c.slug}:0`);
      if (i % 2 === 1) kb.row();
    });
    await ctx.reply('Kategoriyani tanlang:', { reply_markup: kb });
  });

  bot.hears(BTN.regions, async (ctx) => {
    const regs = (await listRegions('uz')).filter((r: any) => r.count > 0);
    const kb = new InlineKeyboard();
    regs.forEach((r: any, i: number) => {
      kb.text(`${r.name} (${r.count})`, `reg:${r.slug}:0`);
      if (i % 2 === 1) kb.row();
    });
    await ctx.reply('Hududni tanlang:', { reply_markup: kb });
  });

  bot.hears(BTN.add, (ctx) => {
    const url = `${config.publicBaseUrl}/add.html`;
    const kb = url.startsWith('https://') ? new InlineKeyboard().url("📝 Ariza to'ldirish", url) : undefined;
    return ctx.reply(
      "Joyingiz (restoran, mehmonxona, dam olish maskani, tur firma) platformada chiqishini xohlaysizmi? " +
        "Arizani to'ldiring — moderatsiyadan so'ng e'lon qilinadi. Qo'shish bepul.",
      { reply_markup: kb },
    );
  });

  // Hudud tanlanganda — tumanlar ro'yxati
  bot.callbackQuery(/^reg:([a-z0-9-]+):0$/, async (ctx) => {
    const region = ctx.match![1];
    const ds = (await listDistrictsWithIds(region)).filter((d) => d.count > 0);
    await ctx.answerCallbackQuery();
    if (!ds.length) {
      const res = await searchPlaces({ region: [region], limit: PAGE });
      return ctx.reply(`Topildi: ${res.total} ta`, { reply_markup: placeListKeyboard(res.items, res.total, 0, `regall:${region}`) });
    }
    const kb = new InlineKeyboard();
    ds.forEach((d, i) => {
      kb.text(`${d.name} (${d.count})`.slice(0, 40), `d:${d.id}`);
      if (i % 2 === 1) kb.row();
    });
    kb.row().text('📋 Butun hudud bo‘yicha', `regall:${region}:0`);
    await ctx.reply('Tumanni tanlang:', { reply_markup: kb });
  });

  // Tuman tanlanganda — undagi kategoriyalar
  bot.callbackQuery(/^d:(\d+)$/, async (ctx) => {
    const id = Number(ctx.match![1]);
    const cats = await districtCategories(id);
    await ctx.answerCallbackQuery();
    if (!cats.length) return ctx.reply('Bu tumanda hozircha e’lon qilingan joy yo‘q.');
    const kb = new InlineKeyboard();
    cats.forEach((c: any, i: number) => {
      kb.text(`${c.icon ?? ''} ${c.name} (${c.count})`.slice(0, 40), `dc:${id}:${c.slug}:0`);
      if (i % 2 === 1) kb.row();
    });
    await ctx.reply('Nima qidiryapsiz?', { reply_markup: kb });
  });

  bot.callbackQuery(/^dc:(\d+):([a-z-]+):(\d+)$/, async (ctx) => {
    const [, id, cat, off] = ctx.match!;
    const offset = Number(off);
    const res = await searchPlaces({ districtId: [Number(id)], category: [cat], limit: PAGE, offset });
    await ctx.answerCallbackQuery();
    const kb = placeListKeyboard(res.items, res.total, offset, `dc:${id}:${cat}`);
    const text = `Topildi: ${res.total} ta. Joyni tanlang:`;
    if (offset > 0) await ctx.editMessageText(text, { reply_markup: kb }).catch(() => ctx.reply(text, { reply_markup: kb }));
    else await ctx.reply(text, { reply_markup: kb });
  });

  bot.callbackQuery(/^(cat|regall):([a-z0-9-]+):(\d+)$/, async (ctx) => {
    const [, kind, slug, off] = ctx.match!;
    const offset = Number(off);
    const res = await searchPlaces(kind === 'cat' ? { category: [slug], limit: PAGE, offset } : { region: [slug], limit: PAGE, offset });
    await ctx.answerCallbackQuery();
    const kb = placeListKeyboard(res.items, res.total, offset, `${kind}:${slug}`);
    const text = `Topildi: ${res.total} ta. Joyni tanlang:`;
    if (offset > 0) await ctx.editMessageText(text, { reply_markup: kb }).catch(() => ctx.reply(text, { reply_markup: kb }));
    else await ctx.reply(text, { reply_markup: kb });
  });

  bot.callbackQuery(/^p:(\d+)$/, async (ctx) => {
    const place = await getPlace(ctx.match![1]);
    await ctx.answerCallbackQuery();
    if (!place) return ctx.reply('Joy topilmadi yoki olib tashlangan.');
    logEvent(place.id, 'view', 'bot').catch(() => {});
    const { text, keyboard } = placeCard(place);
    const photo = place.photos[0]?.url;
    if (photo && text.length <= 1000) {
      await ctx.replyWithPhoto(photo, { caption: text, parse_mode: 'HTML', reply_markup: keyboard })
        .catch(() => ctx.reply(text, { parse_mode: 'HTML', reply_markup: keyboard }));
    } else {
      await ctx.reply(text, { parse_mode: 'HTML', reply_markup: keyboard });
    }
    if (place.category.slug === 'restoran') {
      const m = await getMenu(place.id);
      if (m.items.length) {
        const rows = m.items.slice(0, 25).map((x) => `• ${esc(x.name)}${x.price ? ` — ${x.price.toLocaleString('ru-RU')} so'm` : ''}`);
        await ctx.reply(`🍽 <b>Menyu</b>\n${rows.join('\n')}${m.avgPrice ? `\n\nO'rtacha taom narxi: ${m.avgPrice.toLocaleString('ru-RU')} so'm` : ''}`, { parse_mode: 'HTML' });
      }
    }
    if (place.locationPrecision === 'exact') await ctx.replyWithLocation(place.lat, place.lon).catch(() => {});
  });

  // Qolgan har qanday matn — AI tavsiyaga
  bot.on('message:text', (ctx) => sendRecommendation(ctx, ctx.message.text));

  bot.catch((err) => console.error('[bot]', err.error));
  return bot;
}
