import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import {
  BATCH_SYSTEM_PROMPT,
  BATCH_RULES,
  buildBatchUserPrompt,
} from "@/lib/api/prompts";
import { checkAndIncrementUsage } from "@/lib/usage";
import { applyPreUsageChecks } from "@/lib/security";

const rateLimitMap = new Map<string, { count: number; resetTime: number }>();

function checkRateLimit(ip: string) {
  const now = Date.now();
  const limit = rateLimitMap.get(ip);
  if (!limit || now > limit.resetTime) {
    rateLimitMap.set(ip, { count: 1, resetTime: now + 60000 });
    return { allowed: true, remaining: 4, resetIn: 60 };
  }
  if (limit.count >= 5) { // Lower limit for batch operations
    return { allowed: false, remaining: 0, resetIn: Math.ceil((limit.resetTime - now) / 1000) };
  }
  limit.count++;
  return { allowed: true, remaining: 5 - limit.count, resetIn: Math.ceil((limit.resetTime - now) / 1000) };
}


export async function POST(req: NextRequest) {
  // Security gate — abuse detection, per-IP rate limit, global daily cap
  const preCheck = await applyPreUsageChecks(req);
  if (preCheck) return preCheck;

  const startTime = Date.now();
  const ip = req.headers.get("x-forwarded-for") || "anonymous";
  const rateLimit = checkRateLimit(ip);

  if (!rateLimit.allowed) {
    return NextResponse.json(
      { success: false, error: { code: "RATE_LIMIT_EXCEEDED", message: `Too many requests. Please wait ${rateLimit.resetIn} seconds.` } },
      { status: 429 }
    );
  }

  // Parse body and extract email
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: { code: 'INVALID_INPUT', message: 'Invalid request body.' } }, { status: 400 });
  }
  // S10 修复：不再接受 ?email= 查询参数（与 /api/usage、/api/listing 保持一致），
  // 避免真实用户邮箱进入 CDN / 访问日志 / Referer。
  const email = (body.email as string) || '';

  // Check usage limits
  const { allowed, isSubscribed } = await checkAndIncrementUsage(email);
  if (!allowed) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: isSubscribed ? "SUBSCRIPTION_EXPIRED" : "LIMIT_EXCEEDED",
          message: isSubscribed
            ? "Your subscription has expired. Please renew to continue."
            : "You've used your 3 free uses this month. Upgrade to Pro for unlimited access.",
          upgradeUrl: "/pricing",
        },
      },
      { status: 403 }
    );
  }

  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ success: false, error: { code: "AI_SERVICE_ERROR", message: "DeepSeek API key is not configured." } }, { status: 500 });
  }

  try {
    const { listingsText: listingsTextRaw } = body as { listingsText?: string };

    // S9 修复：listingsText 原先只校验下限 20 字符，没有上限。
    // 一次请求送几 MB 文本 → 巨额 prompt → 巨额 DeepSeek 计费。
    // 批量场景确实需要比单条长，给 8000 字符（约 5-10 条完整 listing），
    // 超出直接 400 让用户拆批，而不是静默截断产生错误结果。
    const MAX_LISTINGS_TEXT = 8_000;
    if (typeof listingsTextRaw !== "string" || listingsTextRaw.trim().length < 20) {
      return NextResponse.json({ success: false, error: { code: "INVALID_INPUT", message: "Please provide listing content to optimize." } }, { status: 400 });
    }
    if (listingsTextRaw.length > MAX_LISTINGS_TEXT) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "INPUT_TOO_LONG",
            message: `Listing content is too long (${listingsTextRaw.length} chars). Please split it into batches of ${MAX_LISTINGS_TEXT} characters or fewer.`,
          },
        },
        { status: 400 }
      );
    }
    const listingsText = listingsTextRaw;

    const openai = new OpenAI({ 
      apiKey,
      baseURL: "https://api.deepseek.com"
    });
    const systemPrompt = `${BATCH_SYSTEM_PROMPT}\n\n${BATCH_RULES}`;
    const userPrompt = buildBatchUserPrompt(listingsText);

    const response = await openai.chat.completions.create({
      model: "deepseek-chat",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      response_format: { type: "json_object" },
      temperature: 0.6,
      max_tokens: 4000,
    });

    const content = response.choices[0]?.message?.content;
    if (!content) throw new Error("Empty response");

    const data = JSON.parse(content);
    return NextResponse.json({
      success: true,
      data,
      meta: { tokens_used: response.usage?.total_tokens || 0, processing_time_ms: Date.now() - startTime },
    });
  } catch (error) {
    console.error("Batch API error:", error);
    return NextResponse.json(
      { success: false, error: { code: "AI_SERVICE_ERROR", message: "Failed to optimize listings. Please try again." } },
      { status: 500 }
    );
  }
}
