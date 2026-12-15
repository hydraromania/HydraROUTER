# 🏠 Localhost Deployment

Run HydraROUTER on your local machine for development and personal use.

---

## 📦 Installation

Install HydraROUTER globally via npm:

```bash
npm install -g HydraROUTER
```

**Requirements:**
- Node.js 20 or higher
- npm 9 or higher

---

## 🚀 Starting the Server

Start HydraROUTER with a single command:

```bash
HydraROUTER
```

The dashboard will automatically open in your browser at `http://localhost:3000`

**Default Configuration:**
- **Dashboard**: `http://localhost:3000`
- **API Endpoint**: `http://localhost:20128/v1`
- **Data Directory**: `~/.HydraROUTER`

---

## 🔧 Configuration

### Custom Data Directory

Set a custom data directory using environment variable:

```bash
DATA_DIR=/path/to/data HydraROUTER
```

### Custom Port

The API port (20128) and dashboard port (3000) are configured in the application. To change them, you'll need to modify the source code or use environment variables if supported.

---

## 🛑 Stopping the Server

Press `Ctrl+C` in the terminal where HydraROUTER is running.

```bash
# In the terminal running HydraROUTER
^C  # Press Ctrl+C
```

The server will gracefully shut down and save all data.

---

## 🔄 Restarting the Server

Simply run the start command again:

```bash
HydraROUTER
```

All your configurations, API keys, and combos are preserved in the data directory.

---

## 📊 Updating HydraROUTER

Update to the latest version:

```bash
npm update -g HydraROUTER
```

Check your current version:

```bash
npm list -g HydraROUTER
```

---

## 🔍 Troubleshooting

### Port Already in Use

If port 20128 or 3000 is already in use:

```bash
# Find process using the port (macOS/Linux)
lsof -i :20128
lsof -i :3000

# Kill the process
kill -9 <PID>
```

### Permission Errors

If you encounter permission errors during installation:

```bash
# Use sudo (not recommended)
sudo npm install -g HydraROUTER

# Or fix npm permissions (recommended)
mkdir ~/.npm-global
npm config set prefix '~/.npm-global'
echo 'export PATH=~/.npm-global/bin:$PATH' >> ~/.bashrc
source ~/.bashrc
```

### Data Directory Issues

If the data directory is not accessible:

```bash
# Check permissions
ls -la ~/.HydraROUTER

# Fix permissions
chmod 755 ~/.HydraROUTER
```

---

## 📁 Data Directory Structure

```
~/.HydraROUTER/
├── db.json           # Main database (providers, combos, settings)
├── logs/             # Application logs
└── cache/            # Temporary cache files
```

**Backup Your Data:**

```bash
# Backup
cp -r ~/.HydraROUTER ~/.HydraROUTER.backup

# Restore
cp -r ~/.HydraROUTER.backup ~/.HydraROUTER
```

---

## 🔗 Next Steps

- [Connect Providers](/providers/subscription.md)
- [Create Combos](/features/combos.md)
- [Integrate with CLI Tools](/integration/cursor.md)
