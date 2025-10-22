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
  rawHtml?: string;
  attachments: AttachmentSummary[];
  inlineImages: InlineImageInfo[];
  mimeStructure: MimePartInfo[];
}

interface MimePartInfo {
  partNumber: string;
  contentType: string;
  contentDisposition?: string;
  contentId?: string;
  size?: number;
  description: string;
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
        console.log("Connected to Gmail IMAP");
        resolve();
      });

      this.imap.once("error", (err: Error) => {
        console.error("IMAP connection error:", err.message);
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

        console.log(`Inbox has ${box.messages.total} messages`);

        // Fetch the latest email
        const fetch = this.imap.seq.fetch(box.messages.total + ":*", {
          bodies: "",
          struct: true,
        });

        fetch.on("message", (msg, seqno) => {
          console.log(`Processing message #${seqno}`);

          let buffer = "";

          msg.on("body", (stream) => {
            stream.on("data", (chunk) => {
              buffer += chunk.toString("utf8");
            });
          });

          msg.once("end", async () => {
            try {
              // Get the raw HTML before CID processing
              const rawHtml = this.extractRawHtml(buffer);

              // Parse with simpleParser - it will still convert CIDs but we have the raw version
              const parsed = await simpleParser(buffer);

              const analysis = await this.analyzeEmail(parsed, rawHtml, buffer);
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
          console.log("Finished fetching messages");
        });
      });
    });
  }

  private extractRawHtml(rawEmail: string): string | undefined {
    // Extract HTML content from raw email without CID processing
    const lines = rawEmail.split("\n");
    let inHtmlSection = false;
    let htmlContent = "";
    let boundary = "";

    // Find the boundary for multipart messages
    const boundaryMatch = rawEmail.match(/boundary="?([^"\s]+)"?/i);
    if (boundaryMatch) {
      boundary = boundaryMatch[1];
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // Look for HTML content type
      if (line.toLowerCase().includes("content-type: text/html")) {
        inHtmlSection = true;
        // Skip headers until we find the empty line
        while (i < lines.length && lines[i].trim() !== "") {
          i++;
        }
        continue;
      }

      // Check if we've hit a boundary (end of this section)
      if (boundary && line.includes(`--${boundary}`)) {
        if (inHtmlSection) {
          break;
        }
        inHtmlSection = false;
        continue;
      }

      // Collect HTML content
      if (inHtmlSection) {
        htmlContent += line + "\n";
      }
    }

    return htmlContent.trim() || undefined;
  }

  private analyzeMimeStructure(rawEmail: string): MimePartInfo[] {
    const parts: MimePartInfo[] = [];
    const lines = rawEmail.split("\n");

    // Find the main content type
    const contentTypeMatch = rawEmail.match(/^Content-Type:\s*([^;\r\n]+)/im);
    if (contentTypeMatch) {
      parts.push({
        partNumber: "1",
        contentType: contentTypeMatch[1].trim(),
        description: "Main message container",
      });
    }

    // Find all boundaries (nested multipart support)
    const boundaryMatches = rawEmail.match(/boundary="?([^"\s\r\n]+)"?/gi);
    const boundaries = boundaryMatches
      ? boundaryMatches
          .map((match) => {
            const boundaryMatch = match.match(/boundary="?([^"\s\r\n]+)"?/i);
            return boundaryMatch ? boundaryMatch[1] : null;
          })
          .filter(Boolean)
      : [];

    if (boundaries.length > 0) {
      let partNumber = 2;

      // Process each boundary
      for (const boundary of boundaries) {
        let inPart = false;
        let currentContentType = "";
        let currentDisposition = "";
        let currentContentId = "";
        let headersDone = false;

        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const trimmedLine = line.trim();

          // Check for boundary start
          if (trimmedLine === `--${boundary}`) {
            if (inPart && currentContentType) {
              // Save the previous part
              let description = this.getPartDescription(
                currentContentType,
                currentDisposition
              );
              parts.push({
                partNumber: partNumber.toString(),
                contentType: currentContentType,
                contentDisposition: currentDisposition || undefined,
                contentId: currentContentId || undefined,
                description,
              });
              partNumber++;
            }

            inPart = true;
            currentContentType = "";
            currentDisposition = "";
            currentContentId = "";
            headersDone = false;
            continue;
          }

          // Check for boundary end
          if (trimmedLine === `--${boundary}--`) {
            if (inPart && currentContentType) {
              let description = this.getPartDescription(
                currentContentType,
                currentDisposition
              );
              parts.push({
                partNumber: partNumber.toString(),
                contentType: currentContentType,
                contentDisposition: currentDisposition || undefined,
                contentId: currentContentId || undefined,
                description,
              });
              partNumber++;
            }
            break;
          }

          if (inPart && !headersDone) {
            // Empty line marks end of headers
            if (trimmedLine === "") {
              headersDone = true;
              continue;
            }

            // Parse headers
            if (line.toLowerCase().startsWith("content-type:")) {
              currentContentType = line.substring(13).split(";")[0].trim();
            } else if (line.toLowerCase().startsWith("content-disposition:")) {
              currentDisposition = line.substring(20).split(";")[0].trim();
            } else if (line.toLowerCase().startsWith("content-id:")) {
              currentContentId = line.substring(11).trim();
            }
          }
        }
      }
    }

    return parts;
  }

  private getPartDescription(contentType: string, disposition: string): string {
    if (contentType.includes("text/plain")) {
      return "Plain text version of the message";
    } else if (contentType.includes("text/html")) {
      return "HTML version of the message";
    } else if (contentType.includes("image/") && disposition === "inline") {
      return "Inline image (embedded in HTML)";
    } else if (contentType.includes("image/")) {
      return "Image attachment";
    } else if (disposition === "attachment") {
      return "File attachment";
    } else if (contentType.includes("multipart/")) {
      return "Container for multiple parts";
    } else {
      return "Other content";
    }
  }

  private async analyzeEmail(
    parsed: ParsedMail,
    rawHtml?: string,
    rawEmail?: string
  ): Promise<EmailAnalysis> {
    const attachments: AttachmentSummary[] = [];
    const inlineImages: InlineImageInfo[] = [];
    const mimeStructure = rawEmail ? this.analyzeMimeStructure(rawEmail) : [];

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
          // Use raw HTML to preserve original cid: references
          const htmlToSearch = rawHtml || parsed.html || "";
          const cidReferences = this.findCidReferences(
            htmlToSearch,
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
      rawHtml: rawHtml || undefined,
      attachments,
      inlineImages,
      mimeStructure,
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
        console.log("Disconnected from Gmail IMAP");
        resolve();
      });
      this.imap.end();
    });
  }
}

function printEmailAnalysis(analysis: EmailAnalysis): void {
  console.log("\n" + "=".repeat(80));
  console.log("EMAIL ANALYSIS");
  console.log("=".repeat(80));

  console.log(`Subject: ${analysis.subject}`);
  console.log(`From: ${analysis.from}`);
  console.log(`Date: ${analysis.date.toISOString()}`);

  // Show MIME structure first to explain what we're looking at
  console.log("\n" + "-".repeat(40));
  console.log("EMAIL STRUCTURE (MIME Parts):");
  console.log("-".repeat(40));
  if (analysis.mimeStructure.length > 0) {
    analysis.mimeStructure.forEach((part) => {
      console.log(`Part ${part.partNumber}: ${part.contentType}`);
      console.log(`  Purpose: ${part.description}`);
      if (part.contentDisposition) {
        console.log(`  Disposition: ${part.contentDisposition}`);
      }
      if (part.contentId) {
        console.log(`  Content-ID: ${part.contentId}`);
      }
      console.log("");
    });
  } else {
    console.log("(Simple single-part message)");
  }

  console.log("\n" + "-".repeat(40));
  console.log("PART CONTENTS:");
  console.log("-".repeat(40));

  // Check what parts actually exist
  const hasTextPlain = analysis.mimeStructure.some((part) =>
    part.contentType.includes("text/plain")
  );
  const hasTextHtml = analysis.mimeStructure.some((part) =>
    part.contentType.includes("text/html")
  );

  if (hasTextPlain) {
    console.log("\nTEXT/PLAIN CONTENT (Part with text/plain):");
    if (analysis.textPlain) {
      console.log(
        analysis.textPlain.substring(0, 500) +
          (analysis.textPlain.length > 500 ? "..." : "")
      );
    } else {
      console.log("(Content exists but could not be extracted)");
    }
  }

  if (hasTextHtml) {
    console.log(
      "\nRAW HTML CONTENT (Part with text/html - original cid: references):"
    );
    if (analysis.rawHtml) {
      console.log(
        analysis.rawHtml.substring(0, 500) +
          (analysis.rawHtml.length > 500 ? "..." : "")
      );
    } else {
      console.log("(HTML part exists but could not extract raw content)");
    }

    console.log(
      "\nPROCESSED HTML CONTENT (mailparser converted cid: to data: URLs):"
    );
    if (analysis.textHtml) {
      console.log(
        analysis.textHtml.substring(0, 500) +
          (analysis.textHtml.length > 500 ? "..." : "")
      );
    } else {
      console.log("(HTML part exists but mailparser could not process it)");
    }
  }

  if (!hasTextPlain && !hasTextHtml) {
    console.log("\n(This email contains no text/plain or text/html parts)");
    console.log(
      "It may be a pure attachment email or have an unusual structure."
    );
  }

  console.log("\n" + "-".repeat(40));
  console.log("ATTACHMENT PARTS (inline images & file attachments):");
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
  console.log("CID REFERENCE ANALYSIS:");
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

    console.log("\nHow This Works:");
    console.log('1. The HTML part contains <img src="cid:..." references');
    console.log("2. Inline image parts have matching Content-ID headers");
    console.log(
      "3. Email clients resolve cid: URLs by finding the matching Content-ID"
    );
    console.log(
      "4. This allows images to be embedded without external HTTP requests"
    );
    console.log("");

    if (analysis.rawHtml && analysis.inlineImages.length > 0) {
      console.log("Key Observations:");
      console.log("- RAW HTML shows original cid: references as sent");
      console.log(
        "- PROCESSED HTML shows how mailparser converts them to data: URLs"
      );
      console.log(
        "- Both reference the same image content, just in different ways"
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
    console.error("Error: Gmail credentials not provided");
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
    console.error("Error:", error);
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch(console.error);
}

export { GmailAnalyzer, EmailAnalysis, AttachmentSummary, InlineImageInfo };
