const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const Gettext = imports.gettext;
const Mainloop = imports.mainloop;
const St = imports.gi.St;
const Clutter = imports.gi.Clutter;
const Atk = imports.gi.Atk;
const Main = imports.ui.main;
const Util = imports.misc.util;
const Cinnamon = imports.gi.Cinnamon;
const {addTween} = imports.ui.tweener;
Gettext.bindtextdomain('Cinnamenu@json', GLib.get_user_data_dir() + '/locale');

var _ = function(str) {
    let cinnamonTranslation = Gettext.gettext(str);
    if (cinnamonTranslation !== str) {
        return cinnamonTranslation;
    }
    return Gettext.dgettext('Cinnamenu@json', str);
};

var wordWrap = text => {
    if (!text) {
        return '';
}
    const matches = text.match(/.{1,80}(\s|$|-|=|\+|_|&|\\)|\S+?(\s|$|-|=|\+|_|&|\\)/g);
    return matches ? matches.join('\n') : text;
};

var escapeMarkup = text => {
    if (!text) {
        return '';
    }
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
};

var graphemeBaseChars = s =>
    //decompose and remove discritics (blocks: Combining Diacritical Marks,
    //Combining Diacritical Marks Extended and Combining Diacritical Marks Supplement)
    s.normalize('NFKD').replace(/[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF]/g, "");

function escapeRegExp(str) {
    // from: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Regular_Expressions
    return str.replace(/[-\/.*+?^${}()|[\]\\]/g, '\\$&'); // $& means the whole matched string
}

//================ Accessibility helpers ====================

var setAccessibleFocus = (actor, focused) => {
    if (!actor) {
        return;
    }
    if (focused) {
        actor.add_accessible_state(Atk.StateType.FOCUSED);
    } else {
        actor.remove_accessible_state(Atk.StateType.FOCUSED);
    }
};

var setAccessibleEnabled = (actor, enabled) => {
    if (!actor) {
        return;
    }
    if (enabled) {
        actor.add_accessible_state(Atk.StateType.ENABLED);
        actor.add_accessible_state(Atk.StateType.SENSITIVE);
    } else {
        actor.remove_accessible_state(Atk.StateType.ENABLED);
        actor.remove_accessible_state(Atk.StateType.SENSITIVE);
    }
};

var setAccessibleDescription = (actor, description) => {
    if (!actor || !description) {
        return;
    }
    const accessible = actor.get_accessible();
    if (accessible) {
        accessible.accessible_description = description;
    }
};

var setAccessibleExpanded = (actor, expandable, expanded) => {
    if (!actor) {
        return;
    }
    if (expandable) {
        actor.add_accessible_state(Atk.StateType.EXPANDABLE);
    } else {
        actor.remove_accessible_state(Atk.StateType.EXPANDABLE);
    }
    if (expanded) {
        actor.add_accessible_state(Atk.StateType.EXPANDED);
    } else {
        actor.remove_accessible_state(Atk.StateType.EXPANDED);
    }
};

//===========================================================

var getThumbnail_gicon = (uri, mimeType, callback) => {
    //Note: this function doesn't check if thumbnail is up to date.
    const file = Gio.File.new_for_uri(uri);

    const isImage = ['image/jpeg', 'image/png', 'image/svg+xml', 'image/tiff', 'image/bmp',
                                                                'image/gif'].includes(mimeType);
    file.query_info_async('standard::size,thumbnail::path', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, null, (obj, res) => {
        try {
            const info = obj.query_info_finish(res);
            const fileSize = info.get_size();
            //----Get thumbnail from cache
            if (!(isImage && fileSize < 50000)) {//Don't bother with thumbnail cache if file is a
                                    //small image, quicker to just create icon from file itself and avoids
                                    //possible out of date cached thumbnail.
                const thumbnailPath = info.get_attribute_byte_string('thumbnail::path');
                if (thumbnailPath && GLib.file_test(thumbnailPath, GLib.FileTest.EXISTS)) {
                    callback(new Gio.FileIcon({ file: Gio.file_new_for_path(thumbnailPath) }));
                    return;
                }
            }

            //----No cached thumbnail available so make icon from image.
            if (isImage && fileSize < 30000000) {//don't read image files > 30MB
                callback(new Gio.FileIcon({ file: file }));
                return;
            }

            //----No thumbnail
            callback(null);
        } catch (e) {
            // Catch errors because it's possible for isFavoriteFile's to no longer exist.
            callback(null);
        }
    });
};

//============================================================

let onlyOneTooltip = null;
var showTooltip = (actor, xpos, ypos, center_on_xpos, text) => {
    if (onlyOneTooltip) {
        global.logWarning("Cinnamenu: Previous tooltip still exists...removing...");
        onlyOneTooltip.destroy();
        onlyOneTooltip = null;
    }
    onlyOneTooltip = new NewTooltip (actor, xpos, ypos, center_on_xpos, text);
};

var hideTooltipIfVisible = () => {
    if (onlyOneTooltip) {
        onlyOneTooltip.destroy();
        onlyOneTooltip = null;
    }
};

class NewTooltip {
    constructor(actor, xpos, ypos, center_on_xpos /*boolean*/, text) {
        this.actor = actor;
        this.xpos = xpos;
        this.ypos = ypos;
        this.center_on_xpos = center_on_xpos;
        this.text = text;
        if (this.text && this.text !== '') {
            this.showTimer = Mainloop.timeout_add(250, () => this.show());
        }
    }

    show() {
        this.showTimer = null;

        this.tooltip = new St.Label({
            name: 'Tooltip'
        });
        this.tooltip.show_on_set_parent = true;
        Main.uiGroup.add_actor(this.tooltip);
        this.tooltip.get_clutter_text().set_markup(this.text);
        this.tooltip.set_style('text-align: left;');

        let tooltipWidth = this.tooltip.get_allocation_box().x2 - this.tooltip.get_allocation_box().x1;
        let tooltipHeight = this.tooltip.get_allocation_box().y2 - this.tooltip.get_allocation_box().y1;
        let monitor = Main.layoutManager.findMonitorForActor(this.actor);
        let tooltipLeft = this.xpos;
        let tooltipTop = this.ypos;
        if (this.center_on_xpos) {
            tooltipLeft -= Math.floor(tooltipWidth / 3);
        }
        tooltipLeft = Math.max(tooltipLeft, monitor.x);
        tooltipLeft = Math.min(tooltipLeft, monitor.x + monitor.width - tooltipWidth);
        tooltipTop = Math.max(tooltipTop, monitor.y);
        tooltipTop = Math.min(tooltipTop, monitor.y + monitor.height - tooltipHeight);

        this.tooltip.set_position(tooltipLeft, tooltipTop);
        this.tooltip.raise_top();
        this.tooltip.show();
    }

    destroy() {
        if (this.showTimer) {
            Mainloop.source_remove(this.showTimer);
            this.showTimer = null;
        }
        if (this.tooltip) {
            this.tooltip.destroy();
            this.tooltip = null;
        }
    }
}

//===================================================
const searchStrPart = (q, str, noFuzzySearch, noSubStringSearch) => {
    if (!str || !q) {
        return 0; //match score = 0
    }

    const str2 = graphemeBaseChars(str).toLocaleUpperCase();
    //q is already graphemeBaseChars().toLocaleUpperCase() in _doSearch()
    let score = 0, bigrams_score = 0;

    if (new RegExp('\\b'+escapeRegExp(q)).test(str2)) { //match substring from beginning of words
        const foundPosition = str2.indexOf(q);
        score = (foundPosition === 0) ? 1.21 : 1.2;//slightly higher score if from beginning
    } else if (!noSubStringSearch && str2.indexOf(q) !== -1) { //else match substring
        score = 1.1;
    } else if (!noFuzzySearch){ //else fuzzy match
        //find longest substring of str2 made up of letters from q
        const found = str2.match(new RegExp('[' + escapeRegExp(q) + ']+','g'));
        let length = 0;
        let longest;
        if (found) {
            for(let i=0; i < found.length; i++){
                if(found[i].length > length){
                    length = found[i].length;
                    longest = found[i];
                }
            }
        }
        if (longest) {
            //get a score for similarity by counting 2 letter pairs (bigrams) that match
            if (q.length >= 2) {
                const max_bigrams = q.length -1;
                let found_bigrams = 0;
                for (let qi = 0; qi < max_bigrams; qi++ ) {
                    if (longest.indexOf(q[qi] + q[qi + 1]) >= 0) {
                        found_bigrams++;
                    }
                }
                bigrams_score = Math.min(found_bigrams / max_bigrams, 1);
            } else {
                bigrams_score = 1;
            }

            //return a fuzzy match score of between 0 and 1.
            score = Math.min(longest.length / q.length, 1.0) * bigrams_score;
        }
    }

    return score;
};

var searchStr = (q, str, noFuzzySearch = false, noSubStringSearch = false) => {
    const separatorIndex = q.indexOf(" ");
    if (separatorIndex < 1) {
        return searchStrPart(q, str, noFuzzySearch, noSubStringSearch);
    }

    //There are two search terms separated by a space.
    const part1Score = searchStrPart(q.slice(0, separatorIndex), str, noFuzzySearch, noSubStringSearch);
    const part2Score = searchStrPart(q.slice(separatorIndex + 1), str, noFuzzySearch, noSubStringSearch);
    const avgScore = (part1Score + part2Score) / 2.0;

    return avgScore;
};

var chromiumProfileDirs = null;
var getChromiumProfileDirs = function() {
    if (chromiumProfileDirs) {
        return chromiumProfileDirs;
    }

    //Find profile dirs of various chromium based browsers
    const appSystem = Cinnamon.AppSystem.get_default();
    chromiumProfileDirs = [];
    [
        [['chromium'], 'chromium'],
        [['google-chrome'], 'google-chrome'],
        [['opera'], 'opera'],
        [['vivaldi'], 'vivaldi-stable'],
        [['BraveSoftware', 'Brave-Browser'], 'brave-browser'],
        [['microsoft-edge'], 'microsoft-edge']
    ].forEach( browser => {
        const path = browser[0];
        const wmClass = browser[1];

        const browserApp = appSystem.lookup_desktop_wmclass(wmClass);
        if (!browserApp) {
            return; //browser not installed
        }
        const appInfo = browserApp.get_app_info();

        const addFolderIfExists = function(subfolder) {
            const bookmarksFile = Gio.File.new_for_path(GLib.build_filenamev(
                                        [GLib.get_user_config_dir(), ...path, subfolder, 'Bookmarks']));
            if (bookmarksFile.query_exists(null)) {
                chromiumProfileDirs.push([path.concat(subfolder), appInfo]);
            } else {
                const bookmarksFile2 = Gio.File.new_for_path(GLib.build_filenamev(
                                        [GLib.get_user_config_dir(), ...path, subfolder, 'AccountBookmarks']));
                if (bookmarksFile2.query_exists(null)) {
                    chromiumProfileDirs.push([path.concat(subfolder), appInfo]);
                }
            }
        };

        addFolderIfExists(''); //i.e. no subfolder
        addFolderIfExists('Default');
        for (let i = 1; i<10; i++) {
            addFolderIfExists('Profile ' + i);
        }
    });

    return chromiumProfileDirs;
};

var scrollToButton = (button, enableAnimation) => {
    if (!button || !button.actor) {
        return false;
    }

    let scrollBox = button.actor.get_parent();
    let i = 0;
    while (!(scrollBox instanceof St.ScrollView)) {
        i++;
        if (i > 10 || !scrollBox) {
            global.logWarning('Cinnamenu: Unable to find scrollbox for' + button.actor.toString());
            return false;
        }
        scrollBox = scrollBox.get_parent();
    }

    const adjustment = scrollBox.vscroll.adjustment;
    let [value, lower, upper, stepIncrement, pageIncrement, pageSize] = adjustment.get_values();
    if (pageSize <= 0) {
        return false;
    }

    let offset = 0;
    const vfade = scrollBox.get_effect('fade');//this always seems to return null?
    if (vfade) {
        offset = vfade.vfade_offset;
    }

    const box = button.actor.get_allocation_box();
    const y1 = box.y1, y2 = box.y2;
    const PADDING_ALLOWANCE = 20; //In case button parent(s) have padding meaning y1 won't go to 0
    if (y1 < value + offset) {
        if (y1 < PADDING_ALLOWANCE) {
            value = 0;
        } else {
            value = Math.max(0, y1 - offset);
        }
    } else if (y2 > value + pageSize - offset) {
        if (y2 > upper - offset - PADDING_ALLOWANCE) {
            value = upper - pageSize;
        } else {
            value = Math.min(upper, y2 + offset - pageSize);
        }
    } else {
        return false;
    }

    if (enableAnimation) {
        addTween(adjustment, {value: value, time: 0.1, transition: 'easeOutQuad'});
    } else {
        adjustment.set_value(value);
    }
    return true;
};

function _launchPamac(pkgName) {
    Util.spawn(['pamac-manager', '--details=' + pkgName]);
}

// launch pamac-manager on app page
var launchPamacForApp = function(app) {
    if (app.get_is_flatpak()) {
        // pamac-manager doesn't open on page of flatpak apps even if flatpak
        // is enabled but let's launch it anyway so user can search for it.
        const pkgName = app.get_flatpak_app_id();
        _launchPamac(pkgName);
    } else {
        const filePath = app.desktop_file_path;
        if (!filePath) return;

        const proc = Gio.Subprocess.new(
            ['pacman', '-Qqo', filePath],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
        );
        proc.communicate_utf8_async(null, null, (obj, res) => {
            try {
                let [success, stdout, stderr] = obj.communicate_utf8_finish(res);
                if (success && stdout) {
                    const foundPkg = stdout.trim();
                    _launchPamac(foundPkg);
                }
            } catch (e) {
                global.logError("pacman check failed: " + e.message);
            }
        });
    }
};

var copyToClipboardAndPaste = (str) => {
    const clipboard = St.Clipboard.get_default();
    clipboard.set_text(St.ClipboardType.CLIPBOARD, str);

    // Simulate "ctrl+v".
    const seat = Clutter.get_default_backend().get_default_seat();
    const virtualDevice = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const time_us = GLib.get_monotonic_time();
    virtualDevice.notify_keyval(time_us, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
    virtualDevice.notify_keyval(time_us, Clutter.KEY_v, Clutter.KeyState.PRESSED);
    virtualDevice.notify_keyval(time_us, Clutter.KEY_v, Clutter.KeyState.RELEASED);
    virtualDevice.notify_keyval(time_us, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
};

module.exports = {
    _,
    wordWrap,
    escapeMarkup,
    graphemeBaseChars,
    setAccessibleFocus,
    setAccessibleEnabled,
    setAccessibleDescription,
    setAccessibleExpanded,
    getThumbnail_gicon,
    showTooltip,
    hideTooltipIfVisible,
    searchStr,
    getChromiumProfileDirs,
    scrollToButton,
    launchPamacForApp,
    copyToClipboardAndPaste
};
