import fs from "fs";
import path from "path";
import { chromium } from "playwright";
import { createCanvas, loadImage } from "canvas";
import readline from "readline";

// Check Node.js version
const nodeVersion = process.version;
const majorVersion = parseInt(nodeVersion.slice(1).split('.')[0]);
if (majorVersion < 18) {
  console.error(`Error: Node.js version ${nodeVersion} is not supported.`);
  console.error('Playwright requires Node.js 18 or higher.');
  console.error('Please run: nvm use v24.12.0 (or another Node 18+ version)');
  process.exit(1);
}

// 4 per image → 2 columns × 2 rows
const COLS = 2, ROWS = 2;
// Process 4 charts at a time (to reduce server load)
const PARALLEL_BATCH_SIZE = 4;
const OUT_W = 2400, OUT_H = 1600;
const GAP = 60;
const CHART_W = (OUT_W - (COLS + 1) * GAP) / COLS;
const CHART_H = (OUT_H - (ROWS + 1) * GAP) / ROWS - 80;

// All sectors and their symbols (from https://merolagani.com/CompanyList.aspx)
// Note: Some sectors may need to be updated by scraping the page
const ALL_SECTORS = {
  "Hydro Power": [
    "AHPC", "BPCL", "CHCL", "NHPC", "SHPC", "HURJA", "AKPL", "BARUN", "API", "NGPL",
    "MHL", "NYADI", "SJCL", "RHPL", "UMHL", "DORDI", "PHCL", "PPL", "UPCL", "SPL",
    "SPDL", "MKJC", "SAHAS", "KKHC", "HPPL", "DHPL", "BHPL", "MHNL", "CHL", "USHL",
    "SPHL", "NHDL", "RADHI", "BNHC", "RHGCL", "KPCL", "TAMOR", "GHL", "EHPL", "MKHC",
    "BEDC", "PMHPL", "KBSH", "MBJC", "GLH", "USHEC", "AKJCL", "LEC", "TPC", "SHEL",
    "PPCL", "TSHL", "SSHL", "JOSHI", "UPPER", "TVCL", "UNHPL", "SPC", "SGHC", "AHL",
    "BHDC", "HDHPC", "MHCL", "SMH", "RFPL", "MEN", "UHEWA", "HHL", "UMRH", "SIKLES",
    "MEL", "RURU", "MAKAR", "DHEL"
  ],
  "Commercial Banks": [
    "ADBL", "CZBIL", "EBL", "GBIME", "HBL", "KBL", "MBL", "NABIL", "NBL", "NICA",
    "NMB", "PCBL", "SANIMA", "SBI", "SBL", "SCB", "PRVU", "NIMB", "LSL"
  ],
  "Development Bank Limited": [
    "CORBL", "EDBL", "GBBL", "JBBL", "MDB", "MNBBL", "NABBC", "SADBL", "SHINE", "SINDU",
    "GRDBL", "MLBL", "LBBL", "KSBBL", "SAPDBL"
  ],
  "Finance": [
    "CFCL", "GFCL", "GMFIL", "ICFC", "JFL", "MFIL", "MPFL", "NFS", "PFL", "PROFL",
    "SIFC", "RLFL", "GUFL", "BFC", "SFCL"
  ],
  "Hotels And Tourism": [
    "OHL", "SHL", "TRH", "CGH", "KDL", "CITY", "BANDIPUR"
  ],
  "Life Insurance": [
    "ALICL", "LICN", "NLIC", "NLICL", "CLI", "RNLI", "ILI", "SNLI", "SJLIC", "SRLI",
    "HLI", "PMLI", "GMLI", "CREST"
  ],
  "Manufacturing And Processing": [
    "BNL", "BNT", "HDL", "NLO", "UNL", "SHIVM", "SARBTM", "SONA", "OMPL", "GCIL",
    "SAGAR", "SAIL", "SYPNL"
  ],
  "Microfinance": [
    "CBBL", "DDBL", "FMDBL", "KMCDB", "NUBL", "SKBBL", "SLBBL", "SWBBL", "MLBBL", "LLBS",
    "JSLBB", "VLBS", "RSDC", "NMBMF", "MERO", "NADEP", "ALBSL", "NMFBS", "GMFBS", "HLBSL",
    "ILBS", "FOWAD", "SMATA", "MSLB", "GILB", "SMB", "GBLBS", "NESDO", "MLBSL", "GLBSL",
    "NICLBSL", "SLBSL", "UNLB", "SWASTIK", "JBLB", "SHLB", "ULBSL", "SMFBS", "WNLB", "SAMAJ",
    "DLBS", "ANLB", "MLBS", "AVYAN", "ACLBSL", "USLB", "CYCL", "SWMF", "NMLBBL", "MATRI",
    "SMPDA"
  ],
  "Non-Life Insurance": [
    "NICL", "NIL", "NLG", "SICL", "PRIN", "RBCL", "IGI", "HEI", "SGIC", "SPIL",
    "SALICO", "UAIL", "NMIC"
  ],
  "Tradings": [
    "BBC", "STC"
  ]
};

// Function to prompt user for sector selection
function promptSectorSelection() {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });

    const sectorNames = Object.keys(ALL_SECTORS);

    console.log("\nAvailable sectors:");
    sectorNames.forEach((sector, index) => {
      const symbolCount = ALL_SECTORS[sector].length;
      console.log(`  ${index + 1}. ${sector} (${symbolCount} companies)`);
    });

    rl.question("\nEnter the number of the sector you want to scrape: ", (answer) => {
      rl.close();
      const selectedIndex = parseInt(answer) - 1;

      if (selectedIndex >= 0 && selectedIndex < sectorNames.length) {
        const selectedSector = sectorNames[selectedIndex];
        const selectedSymbols = ALL_SECTORS[selectedSector];

        if (!selectedSymbols || selectedSymbols.length === 0) {
          console.error(`\nError: ${selectedSector} has no symbols defined yet.`);
          console.error("Please update the ALL_SECTORS object in index.js with symbols for this sector.");
          process.exit(1);
        }

        console.log(`\nSelected sector: ${selectedSector}`);
        console.log(`Number of companies: ${selectedSymbols.length}`);
        resolve({ sector: selectedSector, symbols: selectedSymbols });
      } else {
        console.error("Invalid selection. Please run the script again and select a valid number.");
        process.exit(1);
      }
    });
  });
}

// Function to fetch a single chart
async function fetchChart(browser, symbol, idx, batchNum, batchLength) {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 800 },
    deviceScaleFactor: 2 // Improve screenshot resolution
  });
  try {
    console.log(`  Fetching chart for ${symbol} (${idx + 1}/${batchLength} in batch ${batchNum})...`);
    const url = `https://merolagani.com/CompanyDetail.aspx?symbol=${symbol}`;
    // Use 'domcontentloaded' as it's more reliable than 'networkidle'
    // 'networkidle' can timeout if the page has continuous network activity
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    } catch (e) {
      // Fallback to 'load' if domcontentloaded fails
      await page.goto(url, { waitUntil: "load", timeout: 30000 });
    }

    // Wait for page to load
    await page.waitForTimeout(2000);

    // Dismiss subscription box if it appears
    try {
      // Wait a bit for any modals/popups to appear
      await page.waitForTimeout(1000);

      // Look for the subscription box by text content
      const subscriptionTexts = ['NPR 1,000 for 3 Months', 'SastoShare', 'subscribe'];

      // Try to find elements containing subscription text and close them
      for (const text of subscriptionTexts) {
        try {
          // Find element containing the text
          const element = await page.locator(`text=${text}`).first();
          if (await element.isVisible().catch(() => false)) {
            // Find the closest parent container and look for close button
            const container = element.locator('..');
            const closeBtn = container.locator('button, [class*="close"], [class*="dismiss"], [aria-label*="close" i]').first();

            if (await closeBtn.isVisible().catch(() => false)) {
              await closeBtn.click();
              console.log(`  Closed subscription box for ${symbol}`);
              await page.waitForTimeout(500);
              break;
            }
          }
        } catch (e) {
          // Continue to next text
        }
      }

      // Try common close button selectors
      const closeSelectors = [
        'button[aria-label*="close" i]',
        'button[aria-label*="dismiss" i]',
        '[class*="close"]',
        '[class*="dismiss"]',
        '[class*="modal"] button:last-child',
        '[class*="popup"] button:last-child',
        '[id*="close"]',
        '[id*="dismiss"]'
      ];

      for (const selector of closeSelectors) {
        try {
          const closeBtn = await page.$(selector);
          if (closeBtn) {
            const isVisible = await closeBtn.isVisible();
            if (isVisible) {
              await closeBtn.click();
              console.log(`  Closed subscription box for ${symbol}`);
              await page.waitForTimeout(500);
              break;
            }
          }
        } catch (e) {
          // Continue to next selector
        }
      }

      // Also try pressing Escape key to close any modal
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    } catch (e) {
      // Subscription box might not be present, continue
    }

    // Wait for TradingView chart iframe to load (chart is in iframe on merolagani)
    console.log(`  Waiting for chart iframe to load for ${symbol}...`);

    // Wait for page to initialize
    await page.waitForTimeout(3000);

    // Find the TradingView chart iframe
    let iframeHandle = null;
    try {
      // First try to find TradingView-specific iframe
      iframeHandle = await page.waitForSelector("iframe[src*='charting_library'], iframe[src*='tv-chart'], iframe[src*='en-tv-chart']", {
        timeout: 20000,
        state: "attached"
      });
      console.log(`  Found TradingView iframe for ${symbol}`);
    } catch (e) {
      // Fallback: try any iframe
      try {
        iframeHandle = await page.waitForSelector("iframe", {
          timeout: 15000,
          state: "attached"
        });
        console.log(`  Found iframe (fallback) for ${symbol}`);
      } catch (e2) {
        throw new Error(`No iframe found for ${symbol}: ${e2.message}`);
      }
    }

    if (!iframeHandle) {
      throw new Error(`Could not find iframe containing chart for ${symbol}`);
    }

    // Get the iframe content
    const iframe = await iframeHandle.contentFrame();
    if (!iframe) {
      throw new Error(`Could not access iframe content for ${symbol} - may be cross-origin`);
    }

    console.log(`  Iframe loaded, waiting for TradingView chart to render for ${symbol}...`);

    // Wait for TradingView library to initialize (needs time to load all scripts)
    await iframe.waitForTimeout(7000);

    // Wait for canvas inside iframe
    let chartEl = null;
    try {
      // Wait for canvas to be visible
      await iframe.waitForSelector("canvas", {
        state: "visible",
        timeout: 20000
      });
      chartEl = await iframe.$("canvas");
      console.log(`  Canvas found (visible) in iframe for ${symbol}`);
    } catch (e) {
      // If visible fails, try attached
      try {
        await iframe.waitForSelector("canvas", {
          state: "attached",
          timeout: 15000
        });
        chartEl = await iframe.$("canvas");
        console.log(`  Canvas found (attached) in iframe for ${symbol}`);
      } catch (e2) {
        // Last resort: direct query with retries
        console.log(`  Trying direct query for canvas in iframe for ${symbol}...`);
        for (let retry = 0; retry < 15; retry++) {
          await iframe.waitForTimeout(1000);
          const canvases = await iframe.$$("canvas");
          if (canvases.length > 0) {
            chartEl = canvases[0];
            const isVisible = await chartEl.isVisible().catch(() => false);
            if (isVisible) {
              console.log(`  Canvas found (direct query) in iframe for ${symbol} after ${retry + 1} retries`);
              break;
            }
          }
        }
        if (!chartEl) {
          throw new Error(`Canvas not found in iframe after all attempts for ${symbol}: ${e2.message}`);
        }
      }
    }

    if (!chartEl) {
      throw new Error(`Canvas element not found in iframe for ${symbol}`);
    }

    console.log(`  Canvas successfully located for ${symbol}`);

    // Wait for canvas to be ready and have content
    // Check if canvas has been painted (has non-zero dimensions)
    let canvasReady = false;
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        const box = await chartEl.boundingBox();
        if (box && box.width > 0 && box.height > 0) {
          canvasReady = true;
          break;
        }
      } catch (e) {
        // Canvas might not be ready yet
      }
      const context = iframe || page;
      await context.waitForTimeout(500);
    }

    if (!canvasReady) {
      console.log(`  Warning: Canvas might not be fully ready for ${symbol}, proceeding anyway...`);
    }

    // Zoom out the chart using the zoom out button
    console.log(`  Zooming out chart for ${symbol}...`);
    try {
      // Click zoom out button 10 times with delays between clicks
      for (let i = 0; i < 10; i++) {
        const clicked = await iframe.evaluate(() => {
          const zoomOutButton = document.querySelector(
            '.control-bar__btn.control-bar__btn--zoom-out.apply-common-tooltip'
          );
          if (zoomOutButton) {
            zoomOutButton.click();
            return true;
          }
          return false;
        });

        if (clicked) {
          console.log(`  Clicked zoom out button ${i + 1}/10 for ${symbol}`);
          await iframe.waitForTimeout(300); // Wait between clicks for chart to update
        } else {
          console.log(`  Warning: Zoom out button not found for ${symbol}`);
          break;
        }
      }
      console.log(`  ✓ Zoomed out chart for ${symbol}`);
    } catch (e) {
      console.log(`  Note: Could not zoom out using button for ${symbol}: ${e.message}`);
    }

    // Wait for zoom to apply and chart to re-render
    await iframe.waitForTimeout(1500);

    // Attempt to enable "High and low price labels"
    console.log(`  Enabling price levels for ${symbol}...`);
    try {
      // Right click near the right edge of the chart (where the price scale is)
      const chartWidget = await iframe.$('.chart-widget') || await iframe.$('.tv-chart-container') || iframe.locator('body');
      const box = await chartWidget.boundingBox();
      if (box) {
        // Click on the price scale (approx 20px from right edge)
        await chartWidget.click({
          button: 'right',
          position: { x: box.width - 20, y: box.height / 2 }
        });

        await iframe.waitForTimeout(500);

        // Click 'Labels' in the context menu
        // The menu is HTML elements appended to the body, usually
        const labelsMenu = await iframe.getByText('Labels', { exact: true }).first();
        if (await labelsMenu.isVisible()) {
          await labelsMenu.click();
          await iframe.waitForTimeout(300);

          // Click 'High and low price labels'
          const highLowOption = await iframe.getByText('High and low price labels').first();
          if (await highLowOption.isVisible()) {
            await highLowOption.click();
            console.log(`  ✓ Enabled High/Low labels for ${symbol}`);
          } else {
            console.log(`  Warning: 'High and low price labels' option not found for ${symbol}`);
          }

          // Close menu if it didn't close (click elsewhere or press Escape)
          await page.keyboard.press('Escape');
        } else {
          // Try 'Settings' path if Labels not found directly
          console.log(`  'Labels' menu not found, trying Settings path...`);
          await page.keyboard.press('Escape'); // Close previous menu
          await iframe.waitForTimeout(300);

          // Right click center for Settings
          await chartEl.click({ button: 'right' });
          await iframe.waitForTimeout(500);
          const settingsOption = await iframe.getByText('Settings...').last(); // Usually at bottom

          if (await settingsOption.isVisible()) {
            await settingsOption.click();
            await iframe.waitForTimeout(1000); // Wait for modal

            // Finds 'Scales' tab
            const scalesTab = await iframe.getByText('Scales').first();
            if (await scalesTab.isVisible()) {
              await scalesTab.click();
              await iframe.waitForTimeout(500);

              // Check 'High and low price labels'
              // This is complex as it might be a checkbox input
              // We look for the text and click the checkbox/label associated
              const hlLabel = await iframe.locator('label').filter({ hasText: 'High and low price labels' }).first();
              if (await hlLabel.isVisible()) {
                // Check if already checked?
                // Usually clicking label toggles detailed checkbox
                // Ideally we check state, but blindly clicking might toggle OFF if already ON.
                // Default is OFF, so clicking should turn ON.
                await hlLabel.click();
                console.log(`  ✓ Toggled High/Low labels via Settings for ${symbol}`);
              }

              // Click OK
              const okBtn = await iframe.getByRole('button', { name: 'Ok' }).first();
              if (await okBtn.isVisible()) {
                await okBtn.click();
              }
            }
          }
        }
      }
    } catch (e) {
      console.log(`  Note: Could not enable price levels for ${symbol}: ${e.message}`);
      // Ensure no stray menus blocking view
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    }

    await iframe.waitForTimeout(1000);

    // Extract EPS, P/E ratio, and dividend data from the page
    let eps = null;
    let peRatio = null;
    let dividends = [];

    try {
      // Click on the dividend tab to show the dividend table
      try {
        const dividendTab = await page.$('#navDividend');
        if (dividendTab) {
          await dividendTab.click();
          // Wait for the dividend table to appear
          try {
            await page.waitForSelector('.table-responsive table.table-bordered', { timeout: 3000 });
          } catch (e) {
            // Table might already be visible or selector is different
            await page.waitForTimeout(1000);
          }
          console.log(`  Clicked dividend tab for ${symbol}`);
        } else {
          console.log(`  Dividend tab (#navDividend) not found for ${symbol}`);
        }
      } catch (e) {
        console.log(`  Note: Could not click dividend tab for ${symbol}: ${e.message}`);
      }

      const financialData = await page.evaluate(() => {
        const data = { eps: null, peRatio: null, dividends: [] };

        // Find EPS
        const epsRow = Array.from(document.querySelectorAll('tbody tr')).find(row => {
          const th = row.querySelector('th');
          return th && th.textContent.trim() === 'EPS';
        });
        if (epsRow) {
          const td = epsRow.querySelector('td');
          if (td) {
            const text = td.textContent.trim();
            // Extract number before the span (e.g., "5.96 (FY:082-083, Q:1)" -> "5.96")
            const match = text.match(/^([\d.]+)/);
            if (match) {
              data.eps = match[1];
            }
          }
        }

        // Find P/E Ratio
        const peRow = Array.from(document.querySelectorAll('tbody tr')).find(row => {
          const th = row.querySelector('th');
          return th && th.textContent.trim() === 'P/E Ratio';
        });
        if (peRow) {
          const td = peRow.querySelector('td');
          if (td) {
            const text = td.textContent.trim();
            // Extract number (e.g., "78.99" or "57.57")
            const match = text.match(/^([\d.]+)/);
            if (match) {
              data.peRatio = match[1];
            }
          }
        }

        // Extract dividend data from the dividend table
        // The table appears after clicking #navDividend
        // Table structure: tbody > tr > td[0]=#, td[1]=Fiscal Year, td[2]=Cash Dividend, td[3]=Bonus Share, td[4]=Right Share
        const dividendData = {};

        // Find the dividend table (should be visible after clicking the tab)
        // The table is inside a div.table-responsive, and we need to find it near the #navDividend tab
        let dividendTable = null;

        // Try multiple selectors to find the dividend table
        const tableSelectors = [
          '#navDividend ~ * .table-responsive table',
          '#navDividend ~ .table-responsive table',
          '.table-responsive table.table-bordered',
          '.table-responsive table',
          'table.table-bordered.table-striped'
        ];

        for (const selector of tableSelectors) {
          dividendTable = document.querySelector(selector);
          if (dividendTable) {
            // Verify it's the dividend table by checking for "Fiscal Year" header
            const headers = dividendTable.textContent || '';
            if (headers.includes('Fiscal Year') && (headers.includes('Cash Dividend') || headers.includes('Bonus Share'))) {
              break; // Found the right table
            }
          }
        }

        if (dividendTable) {
          const rows = dividendTable.querySelectorAll('tbody tr');

          rows.forEach(row => {
            const cells = row.querySelectorAll('td');
            if (cells.length >= 5) {
              // Skip header row (check if first cell contains "#" or is a number)
              const firstCell = cells[0].textContent.trim();
              if (firstCell === '#' || firstCell === '' || isNaN(parseInt(firstCell))) {
                return; // Skip header row
              }

              // Extract data from each column
              const fiscalYear = cells[1].textContent.trim();
              const cashDividend = cells[2].textContent.trim();
              const bonusShare = cells[3].textContent.trim();
              const rightShare = cells[4].textContent.trim();

              if (fiscalYear && fiscalYear.match(/^\d{2}-\d{2}$/)) {
                // Initialize entry for this fiscal year with defaults
                dividendData[fiscalYear] = { dividend: '0', bonus: '0', rightShare: '' };

                // Extract cash dividend percentage (e.g., "0.53%" -> "0.53")
                if (cashDividend && cashDividend.trim() && cashDividend.includes('%')) {
                  const divMatch = cashDividend.match(/([\d.]+)%/);
                  if (divMatch) {
                    dividendData[fiscalYear].dividend = divMatch[1];
                  }
                }

                // Extract bonus share percentage (e.g., "10.00%" -> "10.00")
                if (bonusShare && bonusShare.trim() && bonusShare.includes('%')) {
                  const bonusMatch = bonusShare.match(/([\d.]+)%/);
                  if (bonusMatch) {
                    dividendData[fiscalYear].bonus = bonusMatch[1];
                  }
                }

                // Extract right share ratio (e.g., "1:0.5" or "1:1")
                if (rightShare && rightShare.trim() && rightShare.match(/^\d+:\d+(\.\d+)?$/)) {
                  dividendData[fiscalYear].rightShare = rightShare.trim();
                }
              }
            }
          });
        }


        // Convert to array format, sorted by fiscal year (newest first)
        data.dividends = Object.entries(dividendData)
          .map(([fy, values]) => ({
            fiscalYear: fy,
            dividend: values.dividend || '0',
            bonus: values.bonus || '0',
            rightShare: values.rightShare || ''
          }))
          .sort((a, b) => b.fiscalYear.localeCompare(a.fiscalYear)) // Sort descending (newest first)
          .slice(0, 5); // Limit to 5 most recent

        return data;
      });

      eps = financialData.eps;
      peRatio = financialData.peRatio;
      dividends = financialData.dividends || [];

      if (eps || peRatio) {
        console.log(`  Extracted financial data for ${symbol}: EPS=${eps || 'N/A'}, P/E=${peRatio || 'N/A'}`);
      }
      if (dividends.length > 0) {
        console.log(`  Extracted ${dividends.length} dividend records for ${symbol}:`, dividends.map(d => `${d.fiscalYear}(${d.dividend}%/${d.bonus}%/${d.rightShare || 'N/A'})`).join(', '));
      } else {
        console.log(`  No dividend records found for ${symbol}`);
      }
    } catch (e) {
      console.log(`  Note: Could not extract financial data for ${symbol}: ${e.message}`);
    }

    // Take screenshot of the chart iframe (captures everything: chart, axes, legend, etc.)
    const chartBuffer = await iframeHandle.screenshot();

    console.log(`  ✓ Successfully loaded chart for ${symbol}`);
    return { symbol, chartBuffer, success: true, eps, peRatio, dividends };
  } catch (error) {
    console.error(`  ✗ Failed to fetch chart for ${symbol}: ${error.message}`);
    return { symbol, chartBuffer: null, success: false, error: error.message };
  } finally {
    await page.close();
  }
}

(async () => {
  // Prompt user to select a sector
  const { sector: selectedSector, symbols: selectedSymbols } = await promptSectorSelection();

  if (!selectedSymbols || selectedSymbols.length === 0) {
    console.error("No symbols found for selected sector.");
    process.exit(1);
  }

  const browser = await chromium.launch({ headless: true });

  const batchSize = COLS * ROWS; // 4 charts per image
  for (let i = 0; i < selectedSymbols.length; i += batchSize) {
    const batch = selectedSymbols.slice(i, i + batchSize);
    const batchNum = Math.floor(i / batchSize) + 1;
    console.log(`\nProcessing batch ${batchNum} (symbols ${i + 1}-${Math.min(i + batchSize, selectedSymbols.length)} of ${selectedSymbols.length})`);

    // Process charts in sub-batches of 4 to reduce server load
    const results = [];

    // First sub-batch: process 4 charts in parallel
    const firstSubBatch = batch.slice(0, PARALLEL_BATCH_SIZE);
    console.log(`  Processing first sub-batch of ${firstSubBatch.length} charts...`);
    const firstPromises = firstSubBatch.map((symbol, idx) =>
      fetchChart(browser, symbol, idx, batchNum, batch.length)
    );
    const firstResults = await Promise.all(firstPromises);
    results.push(...firstResults);

    // Second sub-batch: process next 4 charts in parallel (if any)
    if (batch.length > PARALLEL_BATCH_SIZE) {
      const secondSubBatch = batch.slice(PARALLEL_BATCH_SIZE);
      console.log(`  Processing second sub-batch of ${secondSubBatch.length} charts...`);
      const secondPromises = secondSubBatch.map((symbol, idx) =>
        fetchChart(browser, symbol, idx + PARALLEL_BATCH_SIZE, batchNum, batch.length)
      );
      const secondResults = await Promise.all(secondPromises);
      results.push(...secondResults);
    }

    // Create a blank canvas
    const canvas = createCanvas(OUT_W, OUT_H);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, OUT_W, OUT_H);

    // Draw all charts on the canvas
    for (let idx = 0; idx < results.length; idx++) {
      const result = results[idx];
      const x = GAP + (idx % COLS) * (CHART_W + GAP);
      const y = GAP + Math.floor(idx / COLS) * (CHART_H + GAP + 50);

      if (result.success && result.chartBuffer) {
        try {
          const img = await loadImage(result.chartBuffer);
          ctx.drawImage(img, x, y, CHART_W, CHART_H);

          // Draw symbol label with EPS, P/E ratio, and dividend info
          ctx.fillStyle = "black";
          ctx.font = "bold 24px Arial";

          // Build label text: "BPCL 9.95 (EPS) 78.99 (P/E) --- [081-082 - 6% - 0%-3:2] [080-081 - 5% - 0% - ]"
          let labelText = result.symbol;
          if (result.eps) {
            labelText += ` ${result.eps} (EPS)`;
          }
          if (result.peRatio) {
            labelText += ` ${result.peRatio} (P/E)`;
          }

          // Add dividend information
          if (result.dividends && result.dividends.length > 0) {
            labelText += ' ---';
            result.dividends.forEach(div => {
              const divStr = ` [${div.fiscalYear} - ${div.dividend}% - ${div.bonus}%${div.rightShare ? ' - ' + div.rightShare : ''}]`;
              labelText += divStr;
            });
          }

          // Draw label (may need to wrap if too long)
          ctx.fillText(labelText, x + 10, y + CHART_H + 40);
        } catch (error) {
          console.error(`  ✗ Failed to draw chart for ${result.symbol}: ${error.message}`);
          ctx.fillStyle = "red";
          ctx.font = "bold 24px Arial";
          ctx.fillText(`${result.symbol} (Error)`, x + 10, y + CHART_H + 40);
        }
      } else {
        // Draw error message on canvas
        ctx.fillStyle = "red";
        ctx.font = "bold 24px Arial";
        ctx.fillText(`${result.symbol} (Error)`, x + 10, y + CHART_H + 40);
      }
    }

    // Create date folder (Y-m-d format) with sector subfolder
    const now = new Date();
    const dateFolder = now.toISOString().split('T')[0]; // YYYY-MM-DD format
    const sectorFolder = selectedSector.replace(/[^a-zA-Z0-9]/g, '_'); // Replace special chars with underscore for folder name
    const datePath = path.join("output", dateFolder, sectorFolder);

    // Create filename from symbols (e.g., "NHPC-UPCL-SPCL.png")
    const filename = batch.join('-') + '.png';

    const outPath = path.join(datePath, filename);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, canvas.toBuffer("image/png"));
    console.log(`Saved ${outPath}`);

    // Rest for 2 seconds before processing next batch (except for the last batch)
    if (i + batchSize < selectedSymbols.length) {
      console.log("  Resting for 2 seconds before next batch...");
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  }

  await browser.close();
})();
