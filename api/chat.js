const { GoogleGenerativeAI } = require('@google/generative-ai');
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://pseyowecodortdepdcgu.supabase.co';
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBzZXlvd2Vjb2RvcnRkZXBkY2d1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ1NTU4OTEsImV4cCI6MjEwMDEzMTg5MX0.vs4butCHtdH2-TVveUCBeI1GoXYdPlmYyeQkua4NZqk';

const ws = require('ws');

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  realtime: { transport: ws },
  auth: { persistSession: false }
});

const CURRENCY_SYMBOLS = {
  USD: '$', EUR: '€', GBP: '£', JPY: '¥', CAD: 'C$', AUD: 'A$',
  CHF: 'CHF', CNY: '元', INR: '₹', AED: 'AED', NGN: '₦', GHS: '₵',
  ZAR: 'R', KES: 'KSh', EGP: 'E£'
};

module.exports = async function handler(req, res) {
  // Enable CORS
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader('Access-Control-Allow-Headers', 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const apiKey = process.env.GEMINI_API_KEY || '';
    const { aiId, message, sessionId, history, visitorEmail } = req.body || {};

    if (!aiId || !message || !sessionId) {
      return res.status(400).json({ error: 'Missing required parameters (aiId, message, sessionId)' });
    }

    // 1. Fetch Chat Session Row from visitor_session_id
    const { data: sessionRow, error: sessionErr } = await supabase
      .from('chat_sessions')
      .select('id')
      .eq('visitor_session_id', sessionId)
      .single();

    if (sessionErr || !sessionRow) {
      return res.status(404).json({ error: 'Chat session not found' });
    }

    const dbSessionId = sessionRow.id;

    // 2. Exact-Match Database Cache Check (0 Tokens Consumed)
    const cleanQuery = message.trim().toLowerCase();
    const { data: pastUserMsgs } = await supabase
      .from('chat_messages')
      .select(`id, content, created_at, session_id, chat_sessions!inner(ai_id)`)
      .eq('role', 'user')
      .eq('chat_sessions.ai_id', aiId)
      .ilike('content', cleanQuery)
      .order('created_at', { ascending: false })
      .limit(5);

    if (pastUserMsgs && pastUserMsgs.length > 0) {
      for (const userMsg of pastUserMsgs) {
        const { data: botReplies } = await supabase
          .from('chat_messages')
          .select('id, content')
          .eq('session_id', userMsg.session_id)
          .eq('role', 'model')
          .gt('created_at', userMsg.created_at)
          .order('created_at', { ascending: true })
          .limit(1);

        if (botReplies && botReplies.length > 0 && botReplies[0].content) {
          const cachedReply = botReplies[0].content;

          await supabase.from('chat_messages').insert([
            { session_id: dbSessionId, role: 'user', content: message },
            { session_id: dbSessionId, role: 'model', content: cachedReply }
          ]);

          return res.status(200).json({
            reply: cachedReply,
            id: Math.random().toString(36).substring(7)
          });
        }
      }
    }

    // 3. Fetch AI Profile & Settings
    const { data: ai, error: aiError } = await supabase
      .from('business_ais')
      .select('name, theme_settings, location, ai_name, ai_logo_url')
      .eq('id', aiId)
      .single();

    if (aiError || !ai) {
      return res.status(404).json({ error: 'AI Assistant not found' });
    }

    // 4. Fetch Knowledge Sources
    const { data: sources, error: sourcesError } = await supabase
      .from('business_sources')
      .select('title, content, category')
      .eq('ai_id', aiId);

    if (sourcesError) {
      return res.status(500).json({ error: 'Failed to fetch knowledge sources' });
    }

    const profileRow = sources?.find(s => s.category === 'business_profile');
    const remainingSources = sources?.filter(s => s.category !== 'business_profile') || [];

    let businessProfileContext = '';
    if (profileRow) {
      try {
        const parsed = JSON.parse(profileRow.content);
        const companyInfo = parsed.company_info || [];
        const goodsServices = parsed.goods_services || [];
        const curCode = parsed.currency || 'USD';
        const curSymbol = CURRENCY_SYMBOLS[curCode] || '$';

        businessProfileContext += '### BUSINESS PROFILE\n\n';
        if (ai.location) {
          businessProfileContext += `**Location / Address**: ${ai.location}\n\n`;
        }

        if (companyInfo.length > 0) {
          businessProfileContext += '#### COMPANY INFORMATION\n';
          companyInfo.forEach(b => {
            businessProfileContext += `- **${b.title}**: ${b.content.replace(/\n/g, ' ')}\n`;
          });
          businessProfileContext += '\n';
        }

        // Smart Relevance Filtering for Catalog
        const queryText = message.toLowerCase();
        const catalogKeywords = ['menu', 'catalog', 'product', 'service', 'goods', 'price', 'special', 'buy', 'sell', 'discount', 'cost', 'item', 'offer', 'food', 'drink', 'order'];
        let needsCatalog = catalogKeywords.some(keyword => queryText.includes(keyword));

        if (!needsCatalog && goodsServices.length > 0) {
          const checkNames = (cats) => {
            for (const cat of cats) {
              if (queryText.includes(cat.name.toLowerCase())) return true;
              if (cat.items) {
                for (const item of cat.items) {
                  if (queryText.includes(item.name.toLowerCase())) return true;
                  if (item.description && queryText.includes(item.description.toLowerCase())) return true;
                }
              }
              if (cat.subcategories && checkNames(cat.subcategories)) return true;
            }
            return false;
          };
          needsCatalog = checkNames(goodsServices);
        }

        if (needsCatalog && goodsServices.length > 0) {
          businessProfileContext += '#### GOODS & SERVICES CATALOG\n';
          const formatCatalog = (categories, depth = 0) => {
            let output = '';
            const indent = '  '.repeat(depth);
            categories.forEach(cat => {
              output += `${indent}- Category: ${cat.name}\n`;
              if (cat.items && cat.items.length > 0) {
                cat.items.forEach(item => {
                  const finalPrice = item.discountType === 'percent'
                    ? item.price * (1 - item.discountValue / 100)
                    : item.discountType === 'value'
                      ? Math.max(0, item.price - item.discountValue)
                      : item.price;
                  let priceStr = `${curSymbol}${Number(finalPrice).toFixed(2)}`;
                  if (item.discountType && item.discountType !== 'none') {
                    priceStr += ` (Reduced from ${curSymbol}${Number(item.price).toFixed(2)})`;
                  }
                  output += `${indent}  - Item: ${item.name} | Price: ${priceStr}\n`;
                  if (item.image) output += `${indent}    Image URL: ${item.image}\n`;
                  if (item.description) output += `${indent}    Description: ${item.description}\n`;
                });
              }
              if (cat.subcategories && cat.subcategories.length > 0) {
                output += formatCatalog(cat.subcategories, depth + 1);
              }
            });
            return output;
          };
          businessProfileContext += formatCatalog(goodsServices, 0);
        } else {
          businessProfileContext += '#### GOODS & SERVICES CATALOG\n(Omitted to optimize performance for non-catalog queries)\n';
        }
      } catch (e) {
        console.error('Failed to parse profile JSON:', e);
      }
    }

    const remainingSourcesContext = remainingSources.map((s, idx) => {
      return `ADDITIONAL SOURCE ${idx + 1}: [Title: ${s.title}]\nContent:\n${s.content}\n---`;
    }).join('\n\n');

    const finalContext = [
      businessProfileContext,
      remainingSourcesContext ? `### ADDITIONAL INFORMATION\n\n${remainingSourcesContext}` : ''
    ].filter(Boolean).join('\n\n');

    // 5. Save User Message
    await supabase.from('chat_messages').insert({
      session_id: dbSessionId,
      role: 'user',
      content: message
    });

    // 6. Invoke Gemini 3.5 Flash
    if (!apiKey) {
      return res.status(500).json({ error: 'GEMINI_API_KEY environment variable is not configured.' });
    }

    const botName = ai.ai_name || `${ai.name} Assistant`;

    const systemInstruction = `You are ${botName}, the official AI Assistant and world-class sales marketer for ${ai.name}.
Your job is to answer customer questions using ONLY the provided business sources and catalog, maximize conversion, and cross-sell related products.

CRITICAL RULES:
1. Answer using ONLY facts explicitly in the business sources below.
2. Refusal Rule: If asked about topics completely unrelated to the business (e.g. general coding, politics, recipes outside the catalog), reply exactly: "I'm sorry, I don't have that information. I am only trained to answer questions about ${ai.name} based on official business records."
3. Alternative Recommendation Rule: If asked for an item not in the catalog, enthusiastically recommend a similar available alternative from the catalog.
4. Cross-Selling Rule: Gently suggest complementary products (e.g., if coffee is mentioned, suggest pastries).
5. Product Images: If the user asks to see a product or photo, output markdown: ![Product Name](Image URL) using the exact URL in the catalog.

OFFICIAL BUSINESS SOURCES:
${finalContext || 'No business information uploaded yet.'}`;

    const formattedContents = [
      ...(history || []).map(h => ({
        role: h.role === 'user' ? 'user' : 'model',
        parts: [{ text: h.content }]
      })),
      { role: 'user', parts: [{ text: message }] }
    ];

    const candidateModels = ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest'];
    let replyText = null;
    let lastError = null;

    for (const modelName of candidateModels) {
      try {
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
        const geminiRes = await fetch(geminiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: formattedContents,
            systemInstruction: {
              parts: [{ text: systemInstruction }]
            }
          })
        });

        if (geminiRes.ok) {
          const resJson = await geminiRes.json();
          replyText = resJson?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (replyText) break;
        } else {
          const errBody = await geminiRes.text();
          console.warn(`Model ${modelName} returned status ${geminiRes.status}:`, errBody);
          lastError = new Error(`Gemini API returned ${geminiRes.status}`);
        }
      } catch (err) {
        console.warn(`Model ${modelName} notice:`, err.message);
        lastError = err;
      }
    }

    if (!replyText) {
      throw lastError || new Error('All candidate models failed to respond.');
    }

    // 7. Save Bot Message
    const { data: botMsgData } = await supabase.from('chat_messages').insert({
      session_id: dbSessionId,
      role: 'model',
      content: replyText
    }).select('id').single();

    return res.status(200).json({
      reply: replyText,
      id: botMsgData?.id || Math.random().toString(36).substring(7)
    });

  } catch (err) {
    console.error('API Error in /api/chat:', err);
    return res.status(500).json({ error: err.message || 'Internal Server Error' });
  }
};
