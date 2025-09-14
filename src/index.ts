#!/usr/bin/env node

import Imap from "imap";
import { simpleParser, ParsedMail, Attachment } from "mailparser";
import { Command } from "commander";
import * as dotenv from "dotenv";
import * as fs from "fs";
import * as path from "path";

// Load environment variables
dotenv.config();

interface EmailAnalysis {
  subject: string;
  from: string;
  date: Date;
  textPlain?: string;
  textHtml?: string;
  attachments: AttachmentSummary[];
  inlineImages: InlineImageInfo[];
}

interface AttachmentSummary {
  filename?: string;
  contentType: string;
  size: number;
  contentId?: string;
  disposition?: string;
  isInline: boolean;
}

interface InlineImageInfo {
  contentId: string;
  filename?: string;
  contentType: string;
  cidReferences: string[];
}

class GmailAnalyzer {
  private imap: Imap;

  constructor(email: string, password: string) {
    this.imap = new Imap({
      user: email,
      password: password,
      host: "imap.gmail.com",
      port: 993,
      tls: true,
      tlsOptions: {
        rejectUnauthorized: false,
      },
    });
  }

  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.imap.once("ready", () => {
        console.log("✅ Connected to Gmail IMAP");
        resolve();
      });

      this.imap.once("error", (err: Error) => {
        console.error("❌ IMAP connection error:", err.message);
        reject(err);
      });

      this.imap.connect();
    });
  }

  async getLatestEmail(): Promise<EmailAnalysis> {
    return new Promise((resolve, reject) => {
      this.imap.openBox("INBOX", true, (err, box) => {
        if (err) {
          reject(err);
          return;
        }

        console.log(`📬 Inbox has ${box.messages.total} messages`);

        // Fetch the latest email
        const fetch = this.imap.seq.fetch(box.messages.total + ":*", {
          bodies: "",
          struct: true,
        });

        fetch.on("message", (msg, seqno) => {
          console.log(`📧 Processing message #${seqno}`);

          let buffer = "";

          msg.on("body", (stream) => {
            stream.on("data", (chunk) => {
              buffer += chunk.toString("utf8");
            });
          });

          msg.once("end", async () => {
            try {
              const parsed = await simpleParser(buffer);
              const analysis = await this.analyzeEmail(parsed);
              resolve(analysis);
            } catch (parseErr) {
              reject(parseErr);
            }
          });
        });

        fetch.once("error", (fetchErr) => {
          reject(fetchErr);
        });

        fetch.once("end", () => {
          console.log("✅ Finished fetching messages");
        });
      });
    });
  }

  private async analyzeEmail(parsed: ParsedMail): Promise<EmailAnalysis> {
    const attachments: AttachmentSummary[] = [];
    const inlineImages: InlineImageInfo[] = [];

    // Process attachments
    if (parsed.attachments) {
      for (const attachment of parsed.attachments) {
        const summary: AttachmentSummary = {
          filename: attachment.filename,
          contentType: attachment.contentType,
          size: attachment.size,
          contentId: attachment.contentId,
          disposition: attachment.contentDisposition,
          isInline: attachment.contentDisposition === "inline",
        };

        attachments.push(summary);

        // Check if it's an inline image
        if (
          summary.isInline &&
          summary.contentId &&
          summary.contentType.startsWith("image/")
        ) {
          const cidReferences = this.findCidReferences(
            parsed.html || "",
            summary.contentId
          );

          inlineImages.push({
            contentId: summary.contentId,
            filename: summary.filename,
            contentType: summary.contentType,
            cidReferences,
          });
        }
      }
    }

    return {
      subject: parsed.subject || "No Subject",
      from: parsed.from?.text || "Unknown Sender",
      date: parsed.date || new Date(),
      textPlain: parsed.text,
      textHtml: parsed.html || undefined,
      attachments,
      inlineImages,
    };
  }

  private findCidReferences(html: string, contentId: string): string[] {
    const references: string[] = [];
    const cidPattern = new RegExp(
      `cid:${contentId.replace(/[<>]/g, "")}`,
      "gi"
    );
    const matches = html.match(cidPattern);

    if (matches) {
      references.push(...matches);
    }

    // Also look for the full content-id format
    const fullCidPattern = new RegExp(`cid:${contentId}`, "gi");
    const fullMatches = html.match(fullCidPattern);

    if (fullMatches) {
      references.push(
        ...fullMatches.filter((match) => !references.includes(match))
      );
    }

    return references;
  }

  async disconnect(): Promise<void> {
    return new Promise((resolve) => {
      this.imap.once("end", () => {
        console.log("👋 Disconnected from Gmail IMAP");
        resolve();
      });
      this.imap.end();
    });
  }
}

function printEmailAnalysis(analysis: EmailAnalysis): void {
  console.log("\n" + "=".repeat(80));
  console.log("📧 EMAIL ANALYSIS");
  console.log("=".repeat(80));

  console.log(`📌 Subject: ${analysis.subject}`);
  console.log(`👤 From: ${analysis.from}`);
  console.log(`📅 Date: ${analysis.date.toISOString()}`);

  console.log("\n" + "-".repeat(40));
  console.log("📝 TEXT/PLAIN CONTENT:");
  console.log("-".repeat(40));
  if (analysis.textPlain) {
    console.log(
      analysis.textPlain.substring(0, 500) +
        (analysis.textPlain.length > 500 ? "..." : "")
    );
  } else {
    console.log("(No plain text content)");
  }

  console.log("\n" + "-".repeat(40));
  console.log("🌐 TEXT/HTML CONTENT:");
  console.log("-".repeat(40));
  if (analysis.textHtml) {
    console.log(
      analysis.textHtml.substring(0, 500) +
        (analysis.textHtml.length > 500 ? "..." : "")
    );
  } else {
    console.log("(No HTML content)");
  }

  console.log("\n" + "-".repeat(40));
  console.log("📎 ATTACHMENTS SUMMARY:");
  console.log("-".repeat(40));
  if (analysis.attachments.length > 0) {
    analysis.attachments.forEach((att, index) => {
      console.log(`${index + 1}. ${att.filename || "Unnamed"}`);
      console.log(`   Type: ${att.contentType}`);
      console.log(`   Size: ${att.size} bytes`);
      console.log(`   Content-ID: ${att.contentId || "None"}`);
      console.log(`   Disposition: ${att.disposition || "None"}`);
      console.log(`   Inline: ${att.isInline ? "Yes" : "No"}`);
      console.log("");
    });
  } else {
    console.log("(No attachments)");
  }

  console.log("\n" + "-".repeat(40));
  console.log("🖼️  INLINE IMAGES & CID REFERENCES:");
  console.log("-".repeat(40));
  if (analysis.inlineImages.length > 0) {
    analysis.inlineImages.forEach((img, index) => {
      console.log(`${index + 1}. ${img.filename || "Unnamed Image"}`);
      console.log(`   Content-ID: ${img.contentId}`);
      console.log(`   Type: ${img.contentType}`);
      console.log(`   CID References Found: ${img.cidReferences.length}`);
      if (img.cidReferences.length > 0) {
        img.cidReferences.forEach((ref) => {
          console.log(`     - ${ref}`);
        });
      }
      console.log("");
    });

    if (analysis.textHtml && analysis.inlineImages.length > 0) {
      console.log("🔍 CID Reference Analysis:");
      console.log(
        "This demonstrates how inline images are referenced in HTML using cid: URLs"
      );
      console.log(
        "that correspond to the Content-ID headers in the email attachments."
      );
    }
  } else {
    console.log("(No inline images found)");
  }

  console.log("=".repeat(80));
}

async function main(): Promise<void> {
  const program = new Command();

  program
    .name("gmail-analyzer")
    .description(
      "Analyze the latest Gmail email via IMAP, focusing on inline images and CID references"
    )
    .version("1.0.0")
    .option("-e, --email <email>", "Gmail email address")
    .option("-p, --password <password>", "Gmail app password")
    .parse();

  const options = program.opts();

  const email = options.email || process.env.GMAIL_EMAIL;
  const password = options.password || process.env.GMAIL_PASSWORD;

  if (!email || !password) {
    console.error("❌ Error: Gmail credentials not provided");
    console.log("Please provide credentials via:");
    console.log("1. Command line: --email <email> --password <app-password>");
    console.log("2. Environment variables: GMAIL_EMAIL and GMAIL_PASSWORD");
    console.log("3. .env file with GMAIL_EMAIL and GMAIL_PASSWORD");
    console.log(
      "\nNote: You need to use an App Password, not your regular Gmail password."
    );
    console.log("Generate one at: https://myaccount.google.com/apppasswords");
    process.exit(1);
  }

  const analyzer = new GmailAnalyzer(email, password);

  try {
    await analyzer.connect();
    const analysis = await analyzer.getLatestEmail();
    await analyzer.disconnect();

    printEmailAnalysis(analysis);
  } catch (error) {
    console.error("❌ Error:", error);
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch(console.error);
}

export { GmailAnalyzer, EmailAnalysis, AttachmentSummary, InlineImageInfo };
