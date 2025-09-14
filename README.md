# Gmail IMAP Email Analyzer

A TypeScript CLI tool that connects to Gmail via IMAP and analyzes the structure of the latest email, with special focus on inline images and their Content-ID (CID) references.

## Features

- 📧 Connects to Gmail using IMAP
- 🔍 Analyzes email structure (text/plain, text/html, attachments)
- 🖼️ Identifies inline images and their CID references
- 📎 Provides detailed attachment summaries
- 🎯 Demonstrates how `cid:` URLs in HTML correspond to Content-ID headers in attachments

## Prerequisites

1. **Gmail Account with 2-Factor Authentication enabled**
2. **App Password generated** (not your regular Gmail password)

### Setting up Gmail App Password

1. Enable 2-factor authentication on your Google account
2. Go to [Google App Passwords](https://myaccount.google.com/apppasswords)
3. Generate an app password for "Mail"
4. Use this app password (not your regular Gmail password)

## Installation

1. Clone or download this project
2. Install dependencies:

   ```bash
   npm install
   ```

3. Set up your credentials (choose one method):

   **Method 1: Environment file**

   ```bash
   cp env.example .env
   # Edit .env with your credentials
   ```

   **Method 2: Environment variables**

   ```bash
   export GMAIL_EMAIL="your-email@gmail.com"
   export GMAIL_PASSWORD="your-app-password"
   ```

## Usage

### Development Mode

```bash
npm run dev
```

### Build and Run

```bash
npm run build
npm start
```

### Command Line Options

```bash
# Use environment variables or .env file
npm run dev

# Or specify credentials directly
npm run dev -- --email your-email@gmail.com --password your-app-password
```

## What It Does

The tool will:

1. **Connect to Gmail IMAP** - Establishes a secure connection to Gmail's IMAP server
2. **Fetch Latest Email** - Retrieves the most recent email from your inbox
3. **Parse Email Structure** - Extracts and analyzes different parts:
   - Subject, sender, date
   - Plain text content
   - HTML content
   - All attachments with metadata
4. **Analyze Inline Images** - Specifically looks for:
   - Images with `Content-Disposition: inline`
   - Content-ID headers in attachments
   - `cid:` references in HTML content
   - Mapping between CID references and actual attachments

## Sample Output

```
================================================================================
📧 EMAIL ANALYSIS
================================================================================
📌 Subject: Welcome Email with Images
👤 From: sender@example.com
📅 Date: 2024-01-15T10:30:00.000Z

----------------------------------------
📝 TEXT/PLAIN CONTENT:
----------------------------------------
Welcome to our service! Please see the attached images...

----------------------------------------
🌐 TEXT/HTML CONTENT:
----------------------------------------
<html><body>
<p>Welcome to our service!</p>
<img src="cid:image001@example.com" alt="Logo">
<p>Here's our logo above.</p>
</body></html>

----------------------------------------
📎 ATTACHMENTS SUMMARY:
----------------------------------------
1. logo.png
   Type: image/png
   Size: 15420 bytes
   Content-ID: <image001@example.com>
   Disposition: inline
   Inline: Yes

----------------------------------------
🖼️  INLINE IMAGES & CID REFERENCES:
----------------------------------------
1. logo.png
   Content-ID: <image001@example.com>
   Type: image/png
   CID References Found: 1
     - cid:image001@example.com

🔍 CID Reference Analysis:
This demonstrates how inline images are referenced in HTML using cid: URLs
that correspond to the Content-ID headers in the email attachments.
================================================================================
```

## Understanding CID References

This tool specifically demonstrates how email clients handle inline images:

1. **HTML Content** contains references like `<img src="cid:image001@example.com">`
2. **Attachments** have corresponding `Content-ID: <image001@example.com>` headers
3. **Email clients** match these to display images inline within the HTML

This is particularly useful for understanding:

- How marketing emails embed images
- Email security implications of inline content
- MIME multipart message structure
- Content-ID header usage in email standards

## Project Structure

```
├── src/
│   └── index.ts          # Main application code
├── dist/                 # Compiled JavaScript (after build)
├── package.json          # Dependencies and scripts
├── tsconfig.json         # TypeScript configuration
├── env.example           # Environment variables template
└── README.md            # This file
```

## Troubleshooting

### Common Issues

1. **"Invalid credentials" error**

   - Make sure you're using an App Password, not your regular Gmail password
   - Verify 2-factor authentication is enabled on your Google account

2. **"Connection timeout" error**

   - Check your internet connection
   - Verify Gmail IMAP is enabled in your Gmail settings

3. **"No messages found" error**
   - Make sure you have at least one email in your inbox
   - The tool fetches the latest email

### Gmail IMAP Settings

Make sure IMAP is enabled in your Gmail account:

1. Go to Gmail Settings → Forwarding and POP/IMAP
2. Enable IMAP access

## Security Notes

- Never commit your `.env` file or real credentials to version control
- App passwords are safer than using your main Gmail password
- The tool only reads emails, it doesn't modify or delete anything
- All connections use TLS encryption

## License

MIT License - feel free to modify and use as needed.
