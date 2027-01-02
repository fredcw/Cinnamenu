const St = imports.gi.St;
const Atk = imports.gi.Atk;
const Clutter = imports.gi.Clutter;
const Cinnamon = imports.gi.Cinnamon;
const Util = imports.misc.util;
const {SignalManager} = imports.misc.signalManager;
const {PopupMenuSection} = imports.ui.popupMenu;

const thisExtension = imports.ui.extension.getCurrentExtension();
const {_} = thisExtension.imports['./utils'];
const {ContextMenu} = thisExtension.imports['./contextmenu'];
const {AppsView} = thisExtension.imports['./appsview'];
const {CategoriesView} = thisExtension.imports['./categoriesview'];
const {Sidebar} = thisExtension.imports['./sidebar'];
const ApplicationsViewMode = Object.freeze({LIST: 0, GRID: 1});
const SidebarPlacement = Object.freeze({TOP: 0, BOTTOM: 1, LEFT: 2, RIGHT: 3});

var Display = class Display {
    constructor (applet) {
        this.applet = applet;
        this.displaySignals = new SignalManager(null);
        const sidebarPlacement = this.applet.settings.showSidebar ?
                            this.applet.settings.sidebarPlacement : SidebarPlacement.BOTTOM;
        switch (sidebarPlacement) {
            case SidebarPlacement.TOP:
                this.applet.menu.setCustomStyleClass('menu-background gridmenu sidebar-top');
                break;
            case SidebarPlacement.LEFT:
                this.applet.menu.setCustomStyleClass('menu-background gridmenu sidebar-left');
                break;
            case SidebarPlacement.BOTTOM:
                this.applet.menu.setCustomStyleClass('menu-background gridmenu sidebar-bottom');
                break;
            case SidebarPlacement.RIGHT:
                this.applet.menu.setCustomStyleClass('menu-background gridmenu sidebar-right');
                break;
        }
        this.sidebar = new Sidebar(this.applet);

        //==================bottomPane (may also be at the top)================
        this.searchView = new SearchView(this.applet);
        this.displaySignals.connect(
            this.searchView.searchEntryText,
            'text-changed',
            (...args) => this.applet._onSearchTextChanged(...args)
        );
        this.displaySignals.connect(
            this.searchView.searchEntryText,
            'key-press-event',
            (...args) => this._onMenuKeyPress(...args)
        );
        this.bottomPane = new St.BoxLayout({});
        if (this.applet.settings.showSidebar && (sidebarPlacement === SidebarPlacement.TOP ||
                                                sidebarPlacement === SidebarPlacement.BOTTOM)) {
            this.bottomPane.add(this.sidebar.sidebarOuterBox, {
                expand: false,
                x_fill: false,
                y_fill: false,
                x_align: St.Align.START,
                y_align: St.Align.MIDDLE
            });
        }
        this.bottomPane.add(this.searchView.searchBox, {
            expand: true,
            x_fill: true,
            y_fill: false,
            x_align: St.Align.END,
            y_align: St.Align.MIDDLE
        });

        //=================middlePane======================
        this.appsView = new AppsView(this.applet);
        this.categoriesView = new CategoriesView(this.applet);
        this.middlePane = new St.BoxLayout({style_class: 'gridmenu-middle-pane'});
        if (this.applet.settings.showSidebar && sidebarPlacement === SidebarPlacement.LEFT) {
            this.middlePane.add(this.sidebar.sidebarOuterBox, {
                expand: false,
                x_fill: false,
                y_fill: false,
                x_align: St.Align.START,
                y_align: St.Align.MIDDLE
            });
        }
        this.middlePane.add(this.categoriesView.groupCategoriesWorkspacesScrollBox, {
            x_fill: false,
            y_fill: false,
            x_align: St.Align.START,
            y_align: St.Align.START
        });
        this.middlePane.add(this.appsView.applicationsScrollBox, {
            x_fill: false,
            y_fill: false,
            x_align: St.Align.START,
            y_align: St.Align.START,
            expand: false
        });
        if (this.applet.settings.showSidebar && sidebarPlacement === SidebarPlacement.RIGHT) {
            this.middlePane.add(this.sidebar.sidebarOuterBox, {
                expand: false,
                x_fill: false,
                y_fill: false,
                x_align: St.Align.START,
                y_align: St.Align.MIDDLE
            });
        }

        //=============mainBox================
        // set style: 'spacing: 0px' so that extra space is not added to mainBox when contextMenuBox is
        // added. Only happens with themes that have set a spacing value on this class.
        this.mainBox = new St.BoxLayout({
            style_class: 'menu-applications-outer-box',
            style: 'spacing: 0px;',
            vertical: true,
            reactive: true,
            show_on_set_parent: false
        });
        if (sidebarPlacement === SidebarPlacement.TOP && this.applet.settings.showSidebar) {
            this.mainBox.add(this.bottomPane);
        }
        this.mainBox.add_actor(this.middlePane);
        if (sidebarPlacement !== SidebarPlacement.TOP || !this.applet.settings.showSidebar) {
            this.mainBox.add(this.bottomPane);
        }

        this.contextMenu = new ContextMenu(this.applet);
        // Note: The context menu is added to the stage by adding it to mainBox with it's height
        // set to 0. contextMenuBox is then positioned at mouse coords and above siblings.
        this.contextMenu.contextMenuBox.height = 0;
        this.mainBox.add(this.contextMenu.contextMenuBox, {
            expand: false,
            x_fill: false,
            x_align: St.Align.START,
            y_align: St.Align.MIDDLE
        });

        //=============menu================
        const section = new PopupMenuSection();
        section.actor.add_actor(this.mainBox);
        this.applet.menu.addMenuItem(section);

        //if a blank part of the menu was clicked on, close context menu
        this.displaySignals.connect(this.mainBox, 'button-release-event',() => {
            if (this.contextMenu.isOpen) {
                this.contextMenu.close();
            }
        });

        //monitor mouse motion to prevent category mis-selection
        this.categoriesView.categoriesBox.set_reactive(true);
        this.displaySignals.connect(this.categoriesView.categoriesBox, 'motion-event',
                                                    () => this.updateMouseTracking());

        if (this.applet.settings.applicationsViewMode === ApplicationsViewMode.LIST) {
            this.appsView.applicationsGridBox.hide();
            this.appsView.applicationsListBox.show();
        } else {
            this.appsView.applicationsListBox.hide();
            this.appsView.applicationsGridBox.show();
        }

        this.mainBox.show();
    }

    updateMouseTracking() {
        this.TRACKING_TIME = 70; //ms
        //keep track of mouse motion to prevent misselection of another category button when moving mouse
        //pointer from selected category button to app button by calculating angle of pointer movement
        let [x, y] = global.get_pointer();
        if (!this.mTrack) {
            this.mTrack = [];
        }
        //compare current position with oldest position in last 0.1 seconds.
        this.mTrack.push({time: Date.now(), x: x, y: y});//push current position onto array
        //remove positions older than TRACKING_TIME ago
        while (this.mTrack[0].time + this.TRACKING_TIME < Date.now()) {
            this.mTrack.shift();
        }
        const dx = x - this.mTrack[0].x;
        const dy = Math.abs(y - this.mTrack[0].y);

        const tan = dx / dy;
        if (this.mainBox.get_direction() === St.TextDirection.LTR) {
            this.badAngle = isFinite(tan) && tan > 0.3;
        } else {
            this.badAngle = isFinite(tan) && tan < -0.3;
        }
    }

    clearFocusedActors() {
        if (this.contextMenu.isOpen) {
            this.contextMenu.close(false);
        }
        this.appsView.leaveAppsViewFocusedActor();
        this.sidebar.leaveSidebarFocusedActor();
        this.categoriesView.allButtonsRemoveFocusAndHover();
    }

    onMenuResized(userWidth, userHeight){ // Resizing callback.
        this.updateMenuSize(userWidth, userHeight);
        // When resizing, no adjustments to app buttons are needed for list view.
        if (this.applet.settings.applicationsViewMode === ApplicationsViewMode.GRID) {
            this.appsView.resizeGrid();
        }
    }

    updateMenuSize(newWidth, newHeight) {
        // If newWidth & newHeight are not supplied, use current settings values.
        if (!newWidth) {
            newWidth = this.applet.settings.customMenuWidth * global.ui_scale;
            newHeight= this.applet.settings.customMenuHeight * global.ui_scale;
        }

        // ----------height--------
        // Note: the stored menu height value is middlePane + bottomPane which is smaller than the
        // menu's actual height. CategoriesView and sidebar height are not automatically
        // set because ScrollBox.set_policy St.PolicyType.NEVER pushes other items off the menu.
        let appsHeight = newHeight - this.bottomPane.height;
        appsHeight = Math.max(appsHeight, 200); // Set minimum height.

        // Set middlePane actors to appsHeight.
        this.appsView.applicationsScrollBox.height = appsHeight;
        this.categoriesView.groupCategoriesWorkspacesScrollBox.height = appsHeight;

        if (this.applet.settings.showSidebar) {
            // Find sidebarOuterBox vertical padding.
            const themeNode = this.sidebar.sidebarOuterBox.get_theme_node();
            const verticalPadding = Math.max(themeNode.get_length('padding-top') +
                                             themeNode.get_length('padding-bottom'),
                                             themeNode.get_length('padding') * 2);

            //set sidebarScrollBox height
            this.sidebar.sidebarScrollBox.set_height(-1); // Undo previous set_height().
            this.sidebar.sidebarScrollBox.set_height(Math.min(appsHeight - verticalPadding,
                                                    this.sidebar.sidebarScrollBox.height));
        }

        // ------------width-------------
        // Note: the stored menu width value is less than the menu's actual width because it doesn't
        // include the outer menuBox padding, margin, etc. appsView width is not set automatically
        // because I don't know how to determine it's available width in order to calculate number
        // of columns to use in Clutter.GridLayout.

        // Find minimum width for categoriesView + sidebar (if present).
        let leftSideWidth = this.categoriesView.groupCategoriesWorkspacesScrollBox.width;
        if (this.applet.settings.showSidebar && (this.applet.settings.sidebarPlacement === SidebarPlacement.LEFT ||
                                                this.applet.settings.sidebarPlacement === SidebarPlacement.RIGHT)) {
            leftSideWidth += this.sidebar.sidebarOuterBox.width;
        }

        // Find minimum width of bottomPane.
        this.searchView.searchEntry.width = 5;  // Set to something small so that it gets set to its minimum value.
        let bottomPaneMinWidth = 0;
        if ((this.applet.settings.sidebarPlacement === SidebarPlacement.TOP ||
                this.applet.settings.sidebarPlacement === SidebarPlacement.BOTTOM) &&
                this.applet.settings.showSidebar) {
            bottomPaneMinWidth = this.bottomPane.width;
        }

        // Find minimum menu width.
        const minWidthForAppsView = 200;
        const minMenuWidth = Math.max(leftSideWidth + minWidthForAppsView, bottomPaneMinWidth);

        // Set applicationsListBox and applicationsGridBox width.
        const menuWidth = Math.max(minMenuWidth, newWidth);
        const appsBoxWidth = Math.floor(menuWidth - leftSideWidth);
        this.appsView.applicationsListBox.width = appsBoxWidth;
        this.appsView.applicationsGridBox.width = appsBoxWidth;
        const gridBoxNode = this.appsView.applicationsGridBox.get_theme_node();
        const gridBoxLRPadding = gridBoxNode.get_padding(St.Side.LEFT) + gridBoxNode.get_padding(St.Side.RIGHT);
        this.currentGridBoxUsableWidth = appsBoxWidth - gridBoxLRPadding;

        // Don't change settings while resizing to avoid excessive disk writes.
        if (!this.applet.resizer.resizingInProgress) {
            this.applet.settings.customMenuHeight = newHeight / global.ui_scale;
            this.applet.settings.customMenuWidth = menuWidth / global.ui_scale;
        }
    }

//--------Key navigation---------

    _getMenuFocusState() {
        const contextMenuButtons = this.contextMenu.contextMenuButtons;
        const appButtons = this.appsView.getActiveButtons();
        const sidebarButtons = this.sidebar.getButtons();
        const categoryButtons = this.categoriesView.buttons;

        const focusedContextMenuItemIndex = this.contextMenu.getCurrentlyFocusedMenuItem();
        const focusedAppItemIndex = appButtons.findIndex(button => button.has_focus);
        const focusedSidebarItemIndex = sidebarButtons.findIndex(button => button.has_focus);
        // When "activate categories on click" is set, currentlyActiveCategoryIndex and
        // focusedCategoryIndex may not be the same.
        const focusedCategoryIndex = categoryButtons.findIndex(button => button.has_focus);

        let currentlyActiveCategoryIndex = categoryButtons.findIndex(button =>
                                                this.applet.currentCategory === button.id ||
                                                (button.id === 'emoji:' && this.applet.currentCategory.startsWith('emoji:')));
        if (currentlyActiveCategoryIndex < 0) {
            currentlyActiveCategoryIndex = 0;
        }

        return {
            contextMenuButtons,
            appButtons,
            sidebarButtons,
            categoryButtons,
            focusedContextMenuItemIndex,
            focusedAppItemIndex,
            focusedSidebarItemIndex,
            focusedCategoryIndex,
            currentlyActiveCategoryIndex,
            focusedContextMenuItemExists: focusedContextMenuItemIndex > -1,
            focusedAppItemExists: focusedAppItemIndex > -1,
            focusedSidebarItemExists: focusedSidebarItemIndex > -1,
            focusedCategoryExists: focusedCategoryIndex > -1
        };
    }

    _leaveCurrentlyFocusedItem(state) {
        if (state.focusedContextMenuItemExists) {
            state.contextMenuButtons[state.focusedContextMenuItemIndex].handleLeave();
        } else if (state.focusedAppItemExists) {
            state.appButtons[state.focusedAppItemIndex].handleLeave();
        } else if (state.focusedSidebarItemExists) {
            state.sidebarButtons[state.focusedSidebarItemIndex].handleLeave();
        } else if (state.focusedCategoryExists) {
            state.categoryButtons[state.focusedCategoryIndex].removeFocusAndHover();
        }
    }

    _focusFirstAvailableAppOrPane(state) {
        if (state.appButtons.length > 0) {
            state.appButtons[0].handleEnter();
        } else if (this.applet.settings.showSidebar && state.sidebarButtons.length > 0) {
            state.sidebarButtons[0].handleEnter();
        } else if (!this.applet.searchActive && this.applet.settings.showCategories && state.categoryButtons.length > 0) {
            state.categoryButtons[state.currentlyActiveCategoryIndex].handleEnter();
        }
    }

    _navigateTab(state, direction, applyRtlSwap = true) {
        let dir = direction;
        if (applyRtlSwap && St.Widget.get_default_direction() === St.TextDirection.RTL) {
            dir = (dir === 'right') ? 'left' : 'right';
        }

        if (this.contextMenu.isOpen) {
            if (state.focusedContextMenuItemExists) {
                state.contextMenuButtons[state.focusedContextMenuItemIndex].handleEnter();
            }
            return;
        }

        const canShowCategories = !this.applet.searchActive && this.applet.settings.showCategories && state.categoryButtons.length > 0;
        const canShowSidebar = this.applet.settings.showSidebar && state.sidebarButtons.length > 0;

        if (dir === 'right') {
            if (canShowCategories &&
                (state.focusedSidebarItemExists || (state.focusedAppItemExists && !this.applet.settings.showSidebar))) {
                state.categoryButtons[state.currentlyActiveCategoryIndex].handleEnter();
            } else if (state.focusedAppItemExists && canShowSidebar) {
                state.sidebarButtons[0].handleEnter();
            } else {
                this._focusFirstAvailableAppOrPane(state);
            }
        } else { // 'left'
            if (state.focusedAppItemExists && canShowCategories) {
                state.categoryButtons[state.currentlyActiveCategoryIndex].handleEnter();
            } else if (canShowSidebar && (state.focusedCategoryExists ||
                    (state.focusedAppItemExists && (this.applet.searchActive || !this.applet.settings.showCategories)))) {
                state.sidebarButtons[0].handleEnter();
            } else {
                this._focusFirstAvailableAppOrPane(state);
            }
        }
    }

    _navigateHorizontal(state, direction) {
        if (this.contextMenu.isOpen) {
            if (state.focusedContextMenuItemExists) {
                state.contextMenuButtons[state.focusedContextMenuItemIndex].handleEnter();
            }
            return;
        }

        const tabDir = direction > 0 ? 'right' : 'left';
        if (state.focusedSidebarItemExists) {
            if (this.applet.settings.sidebarPlacement === SidebarPlacement.LEFT ||
                this.applet.settings.sidebarPlacement === SidebarPlacement.RIGHT) {
                this._navigateTab(state, tabDir);
            } else if (state.sidebarButtons.length > 0) {
                const count = state.sidebarButtons.length;
                const next = (state.focusedSidebarItemIndex + direction + count) % count;
                state.sidebarButtons[next].handleEnter();
            }
        } else if (state.focusedCategoryExists) {
            this._navigateTab(state, tabDir);
            } else {
            const focusedItem = state.focusedAppItemExists ? state.appButtons[state.focusedAppItemIndex] : null;
            if (this.applet.settings.applicationsViewMode === ApplicationsViewMode.LIST ||
                (focusedItem && focusedItem.isSubheading)) {
                this._navigateTab(state, tabDir);
            } else if (state.appButtons.length > 0) {
                const count = state.appButtons.length;
                const next = state.focusedAppItemExists
                    ? (state.focusedAppItemIndex + direction + count) % count
                    : 0;
                state.appButtons[next].handleEnter();
            }
        }
    }

    _navigateContextMenu(contextMenuButtons, currentIndex, direction) {
        const count = contextMenuButtons.length;
        if (count === 0) {
            return;
                }

        let nextIndex;
        if (currentIndex < 0) {
            nextIndex = direction > 0 ? 0 : count - 1;
                } else {
            nextIndex = (currentIndex + direction + count) % count;
                }

        for (let i = 0; i < count; i++) {
            const candidate = contextMenuButtons[nextIndex];
            if (candidate && candidate.action !== null) {
                candidate.handleEnter();
                return;
            }
            nextIndex = (nextIndex + direction + count) % count;
        }
    }

    _navigateVertical(state, direction) {
        if (this.contextMenu.isOpen) {
            this._navigateContextMenu(state.contextMenuButtons, state.focusedContextMenuItemIndex, direction);
            return;
        }

        if (state.focusedAppItemExists) {
            const count = state.appButtons.length;
            const currentIdx = state.focusedAppItemIndex;
            const currentBtn = state.appButtons[currentIdx];

            if (this.applet.settings.applicationsViewMode === ApplicationsViewMode.LIST || currentBtn.isSubheading) {
                const next = (currentIdx + direction + count) % count;
                state.appButtons[next].handleEnter();
            } else if (direction > 0) { // grid view down
                if (state.appButtons[currentIdx + 1]) {
                    const column = currentBtn.actor.layout_column;
                    let next = currentIdx + 1;
                    while (!state.appButtons[next].isSubheading &&
                           state.appButtons[next].actor.layout_column !== column &&
                           state.appButtons[next + 1]) {
                        next++;
                    }
                    state.appButtons[next].handleEnter();
                } else {
                    currentBtn.handleEnter();
                }
            } else { // grid view up
                if (currentIdx > 0) {
                    const column = currentBtn.actor.layout_column;
                    let previous = currentIdx - 1;
                    while (!state.appButtons[previous].isSubheading &&
                           state.appButtons[previous].actor.layout_column !== column &&
                           previous > 0) {
                        previous--;
                    }
                    state.appButtons[previous].handleEnter();
                } else {
                    state.appButtons[0].handleEnter();
                }
            }
        } else if (state.focusedSidebarItemExists) {
            if (this.applet.settings.sidebarPlacement === SidebarPlacement.TOP) {
                this._navigateTab(state, direction > 0 ? 'right' : 'left');
            } else if (this.applet.settings.sidebarPlacement === SidebarPlacement.BOTTOM) {
                this._navigateTab(state, direction > 0 ? 'left' : 'right');
            } else if (state.sidebarButtons.length > 0) {
                const count = state.sidebarButtons.length;
                const next = (state.focusedSidebarItemIndex + direction + count) % count;
                state.sidebarButtons[next].handleEnter();
            }
        } else if (state.focusedCategoryExists) {
            const count = state.categoryButtons.length;
            const next = (state.focusedCategoryIndex + direction + count) % count;
            state.categoryButtons[next].handleEnter();
        } else {
            this._focusFirstAvailableAppOrPane(state);
        }
    }

    _onMenuKeyPress(actor, event) {
        if (this.applet.resizer.resizingInProgress) {
            return Clutter.EVENT_STOP;
        }

        const symbol = event.get_key_symbol();
        const keyCode = event.get_key_code();
        const modifierState = Cinnamon.get_event_state(event);

        const ctrlKey = modifierState === Clutter.ModifierType.CONTROL_MASK;
        const shiftKey = modifierState === Clutter.ModifierType.SHIFT_MASK;
        const altKey = modifierState === Clutter.ModifierType.MOD1_MASK;
        //const altgrKey = modifierState === 128;
        const noModifiers = modifierState === 0;

        //Because Clutter.EVENT_PROPAGATE is returned on KEY_Left and KEY_Right, ignore duplicate
        //event emitted by ibus. https://github.com/linuxmint/cinnamon-spices-applets/issues/3294
        if (!this.lastKeyEventTime) this.lastKeyEventTime = 0;
        const now = Date.now();
        if ((symbol === Clutter.KEY_Left || symbol === Clutter.KEY_KP_Left
                    || symbol === Clutter.KEY_Right || symbol === Clutter.KEY_KP_Right)
                    && noModifiers && (now - this.lastKeyEventTime) <= 80) {
            return Clutter.EVENT_PROPAGATE;
        }
        this.lastKeyEventTime = now;

        const state = this._getMenuFocusState();

        switch (true) {
        case (symbol === Clutter.KEY_KP_Enter || symbol === Clutter.KP_Enter ||
                                            symbol === Clutter.KEY_Return) && ctrlKey:
        case symbol === Clutter.KEY_Menu && noModifiers:
            if (this.contextMenu.isOpen) {
                this.contextMenu.close();
            } else if (state.focusedAppItemExists && state.appButtons[state.focusedAppItemIndex].openContextMenu) {
                state.appButtons[state.focusedAppItemIndex].openContextMenu();
            } else if (state.focusedSidebarItemExists) {
                state.sidebarButtons[state.focusedSidebarItemIndex].openContextMenu();
            } else if (state.focusedCategoryExists) {
                state.categoryButtons[state.focusedCategoryIndex].openContextMenu();
            }
            return Clutter.EVENT_STOP;
        case (symbol === Clutter.KP_Enter || symbol === Clutter.KEY_KP_Enter ||
                                        symbol === Clutter.KEY_Return) && noModifiers:
            if (this.contextMenu.isOpen) {
                if (state.focusedContextMenuItemExists) {
                    state.contextMenuButtons[state.focusedContextMenuItemIndex].activate();
                }
            } else if (state.focusedAppItemExists) {
                state.appButtons[state.focusedAppItemIndex].activate();
            } else if (state.focusedSidebarItemExists) {
                state.sidebarButtons[state.focusedSidebarItemIndex].activate();
            } else if (state.focusedCategoryExists) {
                state.categoryButtons[state.focusedCategoryIndex].selectCategory();
            }
            return Clutter.EVENT_STOP;
        case (symbol === Clutter.unicode_to_keysym("d".charCodeAt(0)) || keyCode === 40 ) && ctrlKey:
            if (state.focusedAppItemExists && state.appButtons[state.focusedAppItemIndex].app?.isApplication) {
                const desktop_file_path = state.appButtons[state.focusedAppItemIndex].app.desktop_file_path;
                Util.spawn(['xdg-open', desktop_file_path]);
                this.applet.menu.close();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        case (symbol === Clutter.KEY_KP_Enter || symbol === Clutter.KP_Enter ||
                    symbol === Clutter.KEY_Return) && shiftKey &&
                    GLib.getenv("XDG_SESSION_TYPE")?.toLowerCase() !== "wayland":
            if (state.focusedAppItemExists && state.appButtons[state.focusedAppItemIndex].app?.isApplication) {
                state.appButtons[state.focusedAppItemIndex].activateAsRoot();
                this.applet.menu.close();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        case (symbol === Clutter.KEY_Up || symbol === Clutter.KEY_KP_Up) && noModifiers:
            this._leaveCurrentlyFocusedItem(state);
            this._navigateVertical(state, -1);
            return Clutter.EVENT_STOP;
        case (symbol === Clutter.KEY_Down || symbol === Clutter.KEY_KP_Down) && noModifiers:
            this._leaveCurrentlyFocusedItem(state);
            this._navigateVertical(state, 1);
            return Clutter.EVENT_STOP;
        case (symbol === Clutter.KEY_Right || symbol === Clutter.KEY_KP_Right) && noModifiers:
            this._leaveCurrentlyFocusedItem(state);
            this._navigateHorizontal(state, 1);
            return Clutter.EVENT_PROPAGATE; // so that left/right can also be used to navigate search entry
        case (symbol === Clutter.KEY_Left || symbol === Clutter.KEY_KP_Left) && noModifiers:
            this._leaveCurrentlyFocusedItem(state);
            this._navigateHorizontal(state, -1);
            return Clutter.EVENT_PROPAGATE; // so that left/right can also be used to navigate search entry
        case (symbol === Clutter.Tab || symbol === Clutter.KEY_Tab) && noModifiers:
            this._leaveCurrentlyFocusedItem(state);
            // In RTL, tabLeft() and tabRight() are already swapped inside _navigateTab when applyRtlSwap=true,
            // so pass applyRtlSwap=false here to keep Tab advancing forward logically.
            this._navigateTab(state, 'right', false);
            return Clutter.EVENT_STOP;
        case (symbol === Clutter.KEY_ISO_Left_Tab || symbol === Clutter.ISO_Left_Tab ||
                            (symbol === Clutter.Tab || symbol === Clutter.KEY_Tab) && shiftKey):
            this._leaveCurrentlyFocusedItem(state);
            this._navigateTab(state, 'left', false);
            return Clutter.EVENT_STOP;
        case symbol === Clutter.Tab && altKey:
            this.applet.menu.close(); // Close menu as alt-tab is used for app-switcher in cinnamon
            return Clutter.EVENT_STOP;
        case (symbol === Clutter.Escape || symbol === Clutter.KEY_Escape) && noModifiers:
            if (this.contextMenu.isOpen) {
                this.contextMenu.close();
            } else {
                this.applet.menu.close();
            }
            return Clutter.EVENT_STOP;
        case symbol === Clutter.KEY_Page_Up && noModifiers:
            this._leaveCurrentlyFocusedItem(state);
            if (state.focusedAppItemExists && state.appButtons.length > 0) {
                state.appButtons[0].handleEnter();
            } else if (state.focusedSidebarItemExists && state.sidebarButtons.length > 0) {
                state.sidebarButtons[0].handleEnter();
            } else if (state.categoryButtons.length > 0) {
                state.categoryButtons[0].handleEnter();
            }
            return Clutter.EVENT_STOP;
        case symbol === Clutter.KEY_Page_Down && noModifiers:
            this._leaveCurrentlyFocusedItem(state);
            if (state.focusedAppItemExists && state.appButtons.length > 0) {
                state.appButtons[state.appButtons.length - 1].handleEnter();
            } else if (state.focusedSidebarItemExists && state.sidebarButtons.length > 0) {
                state.sidebarButtons[state.sidebarButtons.length - 1].handleEnter();
            } else if (state.categoryButtons.length > 0) {
                state.categoryButtons[state.categoryButtons.length - 1].handleEnter();
            }
            return Clutter.EVENT_STOP;
        default:
            return Clutter.EVENT_PROPAGATE;
        }
    }

//-------------------------------

    destroy() {
        this.displaySignals.disconnectAllSignals();
        this.searchView.destroy();
        this.searchView = null;
        this.appsView.destroy();
        this.appsView = null;
        this.sidebar.destroy();
        this.sidebar = null;
        this.categoriesView.destroy();
        this.categoriesView = null;
        this.contextMenu.destroy();
        this.contextMenu = null;
        this.bottomPane.destroy();
        this.middlePane.destroy();
        this.mainBox.destroy();
    }
}

class SearchView {
    constructor(applet) {
        this.applet = applet;
        this.signals = new SignalManager(null);
        this.searchInactiveIcon = new St.Icon({
            style_class: 'menu-search-entry-icon',
            icon_name: 'edit-find',
            accessible_name: _('Search')
        });
        this.searchActiveIcon = new St.Icon({
            style_class: 'menu-search-entry-icon',
            icon_name: 'edit-clear',
            accessible_name: _('Clear')
        });
        this.searchEntry = new St.Entry({
            name: 'menu-search-entry',
            track_hover: true,
            can_focus: true,
            accessible_name: _("Search"),
            accessible_role: Atk.Role.ENTRY
        });
        this.searchEntry.add_accessible_state(Atk.StateType.EDITABLE);

        this.searchEntryText = this.searchEntry.clutter_text;
        this.searchEntry.set_primary_icon(this.searchInactiveIcon);
        this.searchBox = new St.BoxLayout({ style_class: 'menu-search-box' });
        this.searchBox.add(this.searchEntry, { expand: true });
    }

    showAndConnectSecondaryIcon() {
        this.searchEntry.set_secondary_icon(this.searchActiveIcon);
        if (!this.signals.isConnected('secondary-icon-clicked', this.searchEntry)) {
            this.signals.connect(this.searchEntry, 'secondary-icon-clicked', () => {
                this.searchEntryText.set_text('');
            });
        }
    }

    hideAndDisconnectSecondaryIcon() {
        this.searchEntry.set_secondary_icon(null);
        if (this.signals.isConnected('secondary-icon-clicked', this.searchEntry)) {
            this.signals.disconnect('secondary-icon-clicked', this.searchEntry);
        }
    }

    tweakTheme() {
        this.searchBox.style = 'min-width: 160px; ';

        //make searchBox l/r padding & margin symmetrical when it uses the full width of the menu.
        if (this.applet.settings.sidebarPlacement === SidebarPlacement.RIGHT ||
                    this.applet.settings.sidebarPlacement === SidebarPlacement.LEFT ||
                    !this.applet.settings.showSidebar) {
            //set left padding of searchBox to match right padding
            const searchBoxNode = this.searchBox.get_theme_node();
            const searchBoxPaddingRight = searchBoxNode.get_padding(St.Side.RIGHT);
            this.searchBox.style += `padding-left: ${searchBoxPaddingRight}px; `;

            //deal with uneven searchBox margins and uneven mainBox paddings by setting searchBox margins.
            const searchBoxMarginLeft = searchBoxNode.get_margin(St.Side.LEFT);
            const mainBoxNode = this.applet.display.mainBox.get_theme_node();
            const mainBoxPaddingRight = mainBoxNode.get_padding(St.Side.RIGHT);
            const mainBoxPaddingLeft = mainBoxNode.get_padding(St.Side.LEFT);
            const newMargin = Math.max(searchBoxMarginLeft, mainBoxPaddingRight, mainBoxPaddingLeft);
            this.searchBox.style += `margin-left: ${newMargin - mainBoxPaddingLeft}px; ` +
                                                `margin-right: ${newMargin - mainBoxPaddingRight}px; `;
        }
    }

    destroy() {
        this.signals.disconnectAllSignals();
        this.searchInactiveIcon.destroy();
        this.searchActiveIcon.destroy();
        this.searchEntry.destroy();
        this.searchBox.destroy();
    }
}
